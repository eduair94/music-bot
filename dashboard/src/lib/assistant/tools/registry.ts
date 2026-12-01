/**
 * The tool registry and the one place a tool call runs.
 *
 * `runTool` is the only door the agent loop uses: it resolves the tool,
 * enforces the sign-in gate, parses the model's input, races the work against
 * a timeout, turns confirm tools into signed Confirm cards and contains
 * every error. Tools never see the model's raw input and never throw past here.
 *
 * Later tasks add their tools to `TOOLS`; the list is sorted by name so the
 * tool definitions sent to the model are byte-stable across deploys (prompt cache).
 */

import { MAX_TOKEN_CHARS } from "../confirm-token";
import { invalid } from "./errors";
import { GUILD_TOOLS } from "./guild";
import { getBotStatusTool, searchCommandsTool } from "./knowledge";
import { navigateTool } from "./navigate";
import { PLAYLIST_TOOLS } from "./playlists";
import type { AssistantTool, Prepared, ToolContext, ToolDeps, ToolResult } from "./types";

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_RESULT_CHARS = 4000;

const compareNames = (a: AssistantTool, b: AssistantTool) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export const TOOLS: readonly AssistantTool[] = Object.freeze([searchCommandsTool, getBotStatusTool, navigateTool, ...GUILD_TOOLS, ...PLAYLIST_TOOLS].sort(compareNames));

const BY_NAME: ReadonlyMap<string, AssistantTool> = new Map(TOOLS.map((tool) => [tool.name, tool]));

export function getTool(name: string): AssistantTool | undefined {
  return BY_NAME.get(name);
}

export function toolDefinitions(): { name: string; description: string; input_schema: Record<string, unknown>; strict: true }[] {
  return TOOLS.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema, strict: true as const }));
}

const TIMED_OUT = Symbol("timed out");

/** Resolves with `TIMED_OUT` after `ms`; a rejection that arrives after that is swallowed. */
async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  work.catch(() => {});
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const isPrepared = (value: Prepared<any> | ToolResult): value is Prepared<any> => "card" in value;

/** Runs one resolved tool. `runTool` is this plus the name lookup; exported so the framework can be tested with fake tools. */
export async function runResolvedTool(tool: AssistantTool, input: unknown, ctx: ToolContext, deps: ToolDeps): Promise<ToolResult> {
  const signInResult = (reason: string): ToolResult => {
    ctx.emit({ type: "signin", reason });
    return { ok: false, error: "sign_in_required", summary: "The visitor is not signed in; a sign-in prompt was shown." };
  };
  if (tool.auth === "session" && !ctx.user) return signInResult("Sign in with Discord to do that.");

  // A tool that outlives its timeout must not touch the conversation afterwards.
  let open = true;
  const toolCtx: ToolContext = {
    ...ctx,
    emit: (event) => {
      if (open) ctx.emit(event);
    },
  };

  try {
    const parsed = tool.parse(input);
    if (!parsed.ok) return invalid(parsed.error);
    const value = parsed.value;

    const confirm = tool.needsConfirm ? tool.needsConfirm(value) : tool.kind === "confirm";
    if (confirm && !tool.prepare) throw new Error("confirm tool has no prepare");
    // Confirm cards are signed to the member who asked, so an anonymous visitor cannot get one.
    if (confirm && !ctx.user) return signInResult("Sign in with Discord to do that.");
    const work = confirm ? tool.prepare!(value, toolCtx, deps) : tool.execute(value, toolCtx, deps);

    const outcome = await withTimeout(work, tool.timeoutMs?.(value) ?? DEFAULT_TIMEOUT_MS);
    if (outcome === TIMED_OUT) {
      return { ok: false, error: "timeout", summary: "That took too long; it may still happen." };
    }
    if (!confirm) return outcome as ToolResult;
    if (!isPrepared(outcome)) return outcome;

    const signed = deps.signConfirm({ userId: ctx.user!.id, tool: tool.name, args: outcome.args });
    if (signed.token.length > MAX_TOKEN_CHARS) {
      return invalid("That change is too big to confirm here; use the dashboard page instead.");
    }
    ctx.emit({
      type: "confirm",
      id: signed.jti,
      title: outcome.card.title,
      lines: outcome.card.lines,
      token: signed.token,
      expiresAt: signed.expiresAt,
    });
    return { ok: true, status: "awaiting_confirmation", summary: outcome.card.title };
  } catch (error) {
    // The message only: the input may hold what the visitor typed.
    console.warn(`[assistant] tool ${tool.name} failed:`, error instanceof Error ? error.message : String(error));
    return { ok: false, error: "failed", summary: "Something went wrong." };
  } finally {
    open = false;
  }
}

export async function runTool(name: string, input: unknown, ctx: ToolContext, deps: ToolDeps): Promise<ToolResult> {
  const tool = getTool(name);
  if (!tool) return invalid("Unknown tool.");
  return runResolvedTool(tool, input, ctx, deps);
}

/** `text` cut to `length` characters, without leaving half a surrogate pair at the end. */
function cutText(text: string, length: number): string {
  const cut = text.slice(0, Math.max(0, length));
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * `render(prefix)` with the longest prefix of `text` that keeps the output
 * within the budget. Escaping makes a character cost up to 7 in the output,
 * so shrink by the overshoot until it fits.
 */
function fitPrefix(text: string, render: (prefix: string) => string): string {
  let length = Math.min(text.length, MAX_RESULT_CHARS);
  for (;;) {
    const prefix = cutText(text, length);
    const out = render(prefix);
    if (out.length <= MAX_RESULT_CHARS || prefix.length === 0) return out;
    length = prefix.length - Math.max(1, out.length - MAX_RESULT_CHARS);
  }
}

/**
 * What goes back to the model as the tool result: JSON of
 * `{ok, status?, error?, summary, data?}`, at most 4000 characters.
 *
 * A result that fits is returned as is. Otherwise it is serialized again with
 * `truncated: true`: `ok`, `status`, `error` and `summary` stay whole (the
 * summary is cut only when it alone exceeds the budget, and then `data` goes),
 * and `data` becomes the start of its own JSON text as a string. Data that
 * cannot be serialized (a cycle, a BigInt) is dropped. Never throws, never
 * returns invalid JSON.
 */
export function toolResultContent(result: ToolResult): string {
  const { ok, status, error, summary, data } = result;
  try {
    const full = JSON.stringify({ ok, status, error, summary, data });
    if (full.length <= MAX_RESULT_CHARS) return full;
  } catch {
    // Unserializable data: fall through to the form without it.
  }

  const render = (summaryText: string, dataText?: string) =>
    JSON.stringify({ ok, status, error, summary: summaryText, ...(dataText === undefined ? {} : { data: dataText }), truncated: true });

  const withoutData = render(summary);
  if (withoutData.length > MAX_RESULT_CHARS) return fitPrefix(summary, (text) => render(text));

  let dataText: string | undefined;
  try {
    dataText = typeof data === "string" ? data : JSON.stringify(data);
  } catch {
    dataText = undefined;
  }
  if (!dataText) return withoutData;
  return fitPrefix(dataText, (text) => render(summary, text));
}
