/**
 * The assistant's agent loop: a manual tool loop on the Messages API.
 *
 * Each round streams one model call (text deltas go straight to the visitor),
 * appends the assistant turn verbatim, runs that turn's `tool_use` blocks in
 * parallel and appends ONE user message with exactly one `tool_result` per
 * `tool_use`, in order. It repeats under round and tool budgets, a deadline
 * and the client's abort signal.
 *
 * The model call and the tool runner are injected, so this file is pure (no
 * `server-only`, no `@/` imports) and fully testable with a scripted fake.
 * Nothing here logs message text or tool input.
 */

import type { AgentLimits } from "./config";
import type { AssistantEvent, ErrorCode, FinishReason } from "./sse";
import { toolResultContent } from "./tools/registry";
import type { ToolKind, ToolResult } from "./tools/types";
import type { ChatMessage } from "./validate";

export type ApiMessage = { role: "user" | "assistant" | "system"; content: unknown };

export interface ModelTurn {
  /** The assistant message's content blocks, thinking blocks (with signatures) included. */
  content: Array<Record<string, any>>;
  stopReason: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}

/** One streamed model call. Throws `{ reason: ClaudeFailure }` (a `ClaudeCallError`) on failure. */
export type StreamModel = (req: {
  messages: ApiMessage[];
  toolChoice: "auto" | "none";
  signal: AbortSignal;
  onText: (delta: string) => void;
}) => Promise<ModelTurn>;

export interface ToolLog {
  name: string;
  kind: ToolKind;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface AgentResult {
  finishReason: FinishReason;
  rounds: number;
  tools: ToolLog[];
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
  costUsd: number;
  errorCode?: ErrorCode;
}

export const REFUSAL_TEXT = "Sorry, I can't help with that one.";

const TOO_MANY_TEXT = "Too many actions at once; ask again for the rest.";
const TIMEOUT_MESSAGE = "That took too long. Try a shorter request.";
const UNAVAILABLE_MESSAGE = "The assistant is unavailable right now. Try again in a few minutes.";
const UPSTREAM_MESSAGE = "Something went wrong on our side. Try again.";
const FAILED_RESULT: ToolResult = { ok: false, error: "failed", summary: "Something went wrong." };

const ABORTED = Symbol("aborted");

/** A history message as the API takes it: a question's images first, then its text. */
function toApiMessage({ role, content, images }: ChatMessage): ApiMessage {
  if (!images?.length) return { role, content };
  return {
    role,
    content: [...images.map(({ type, data }) => ({ type: "image", source: { type: "base64", media_type: type, data } })), { type: "text", text: content }],
  };
}

/**
 * `work`, or `ABORTED` as soon as `signal` aborts, whichever comes first, so a
 * model or tool that ignores its signal cannot hold the turn past the deadline.
 * A rejection that arrives after the abort is swallowed.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.resolve(ABORTED);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(ABORTED);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function failureReason(error: unknown): unknown {
  return typeof error === "object" && error !== null ? (error as { reason?: unknown }).reason : undefined;
}

export async function runAgentTurn(opts: {
  history: ChatMessage[];
  /** The per-turn context message, `contextMessage(...)`. */
  context: string;
  model: StreamModel;
  /** Should not throw (a throw is answered as a failed tool); gets the combined client + deadline signal. */
  runTool: (name: string, input: unknown, signal: AbortSignal) => Promise<ToolResult>;
  /** Must not throw, also for a name the registry does not know. */
  toolInfo: (name: string) => { kind: ToolKind; label: string };
  /** Must not throw. Never called after the turn has returned. */
  emit: (event: AssistantEvent) => void;
  signal: AbortSignal;
  limits: AgentLimits;
}): Promise<AgentResult> {
  const { limits } = opts;

  // Once the turn has returned, nothing that is still settling may reach the visitor or the log.
  let finished = false;
  const emit = (event: AssistantEvent) => {
    if (!finished) opts.emit(event);
  };

  // The SDK timeout only bounds time-to-headers, so the deadline is enforced here.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), limits.deadlineMs);
  const signal = AbortSignal.any([opts.signal, deadline.signal]);

  // The validator accepts blank assistant turns but the API rejects empty text
  // blocks; dropping them is safe because the API merges consecutive same-role turns.
  const messages: ApiMessage[] = [
    ...opts.history.filter((m) => m.content.trim() !== "").map(toApiMessage),
    { role: "system", content: opts.context },
  ];

  const tools: ToolLog[] = [];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  let costUsd = 0;
  let model = "";
  let rounds = 0;
  let toolCalls = 0;

  const result = (finishReason: FinishReason, errorCode?: ErrorCode): AgentResult => ({
    finishReason,
    rounds,
    tools,
    model,
    usage,
    costUsd,
    ...(errorCode ? { errorCode } : {}),
  });

  const fail = (code: ErrorCode, message: string): AgentResult => {
    emit({ type: "error", code, message });
    return result("error", code);
  };

  /** The result to stop with when the client left or the deadline passed; null while the turn may go on. */
  const stopped = (): AgentResult | null => {
    // A visitor who left gets nothing more, not even an error.
    if (opts.signal.aborted) return result("aborted");
    if (deadline.signal.aborted) {
      emit({ type: "error", code: "timeout", message: TIMEOUT_MESSAGE });
      return result("timeout", "timeout");
    }
    return null;
  };

  const runOne = async (use: Record<string, any>): Promise<ToolResult> => {
    if (signal.aborted) return FAILED_RESULT; // never start new work after an abort; the round is dropped anyway
    const name = String(use.name);
    const info = opts.toolInfo(name);
    emit({ type: "tool_call", id: use.id, name, label: info.label });
    const startedAt = Date.now();
    let outcome: ToolResult;
    try {
      outcome = await opts.runTool(name, use.input, signal);
    } catch {
      // The tool name only: the error may carry what the visitor typed.
      console.warn(`[assistant] tool ${name} threw past runTool`);
      outcome = FAILED_RESULT;
    }
    if (finished || signal.aborted) return outcome;
    tools.push({ name, kind: info.kind, ok: outcome.ok, ms: Date.now() - startedAt, ...(outcome.ok ? {} : { error: outcome.error ?? "failed" }) });
    emit({
      type: "tool_result",
      id: use.id,
      ok: outcome.ok,
      summary: outcome.summary,
      ...(outcome.error === "sign_in_required" ? { signIn: true as const } : {}),
    });
    return outcome;
  };

  try {
    for (;;) {
      const halt = stopped();
      if (halt) return halt;

      rounds++;
      // The last round, or a spent tool budget, gets a text-only call so the visitor still gets an answer.
      const forced = rounds >= limits.maxRounds || toolCalls >= limits.maxToolCallsPerChat;
      let streamed = false;
      let turn: ModelTurn | typeof ABORTED;
      try {
        turn = await untilAborted(
          opts.model({
            messages: [...messages],
            toolChoice: forced ? "none" : "auto",
            signal,
            onText: (delta) => {
              if (signal.aborted || delta.length === 0) return;
              streamed = true;
              emit({ type: "text", delta });
            },
          }),
          signal,
        );
      } catch (error) {
        const halted = stopped();
        if (halted) return halted;
        const reason = failureReason(error);
        if (reason === "aborted") return result("aborted");
        if (reason === "unavailable" || reason === "unconfigured") return fail("unavailable", UNAVAILABLE_MESSAGE);
        return fail("upstream", UPSTREAM_MESSAGE);
      }
      if (turn === ABORTED) return stopped() ?? result("aborted");

      usage.inputTokens += turn.inputTokens;
      usage.outputTokens += turn.outputTokens;
      usage.cacheReadTokens += turn.cacheReadTokens;
      costUsd += turn.costUsd;
      model = turn.model;

      if (turn.stopReason === "refusal") {
        if (!streamed) emit({ type: "text", delta: REFUSAL_TEXT });
        return result("refusal");
      }
      if (turn.stopReason === "max_tokens") return result("max_tokens");

      const uses = turn.content.filter((block) => block?.type === "tool_use");
      // `tool_choice: none` cannot return tool calls; were one to slip through, the turn still ends here.
      if (forced) return result("budget");
      if (uses.length === 0) return result("end");

      messages.push({ role: "assistant", content: turn.content });
      const halted = stopped();
      if (halted) return halted;

      const allowed = Math.max(0, Math.min(limits.maxCallsPerRound, limits.maxToolCallsPerChat - toolCalls));
      toolCalls += Math.min(allowed, uses.length);
      const outcomes = await untilAborted(
        Promise.all(uses.map((use, i) => (i < allowed ? runOne(use) : Promise.resolve<ToolResult>({ ok: false, summary: TOO_MANY_TEXT })))),
        signal,
      );
      if (outcomes === ABORTED) return stopped() ?? result("aborted");

      messages.push({
        role: "user",
        content: uses.map((use, i) => ({
          type: "tool_result",
          tool_use_id: use.id,
          content: toolResultContent(outcomes[i]),
          is_error: !outcomes[i].ok,
        })),
      });
    }
  } finally {
    finished = true;
    clearTimeout(timer);
  }
}
