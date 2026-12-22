import { auth } from "@/auth";
import { LOCALE_INFO } from "@/i18n/locales";
import { isSameOrigin } from "@/lib/admin/guards";
import { runAgentTurn, type AgentResult } from "@/lib/assistant/agent";
import { readJson } from "@/lib/assistant/body";
import { MAX_IMAGE_CHARS, MAX_IMAGES_PER_REQUEST } from "@/lib/assistant/images";
import { checkTurnLimits, clientIp } from "@/lib/assistant/limits";
import { contextMessage } from "@/lib/assistant/prompt";
import { assistantRuntime, streamModelFor, toolDepsFor, turnContext, writeTurnLog } from "@/lib/assistant/server-deps";
import { guildIdFromPath } from "@/lib/assistant/sitemap";
import type { AssistantEvent, ErrorCode } from "@/lib/assistant/sse";
import { createChatStream, SSE_HEADERS } from "@/lib/assistant/stream-response";
import { buildTurnLog, trackTargetGuild } from "@/lib/assistant/telemetry";
import { getTool, runTool } from "@/lib/assistant/tools/registry";
import type { ToolDeps, ToolKind } from "@/lib/assistant/tools/types";
import { parseChatRequest } from "@/lib/assistant/validate";
import { NextResponse } from "next/server";
import { currentClaudeModel } from "../../../../../../shared/ai/claudeModels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Far above any valid chat (12 000 characters of text and its images, ~2.7 MB); a bigger body is not read at all. The proxy in front takes 3 MB at least. */
const MAX_BODY_BYTES = 64 * 1024 + MAX_IMAGES_PER_REQUEST * MAX_IMAGE_CHARS;
const UPSTREAM_MESSAGE = "Something went wrong on our side. Try again.";

function refused(status: number, error: ErrorCode | "forbidden", message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return NextResponse.json({ error, message, ...extra }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** Chip text and kind for a tool call; a name the registry does not know still gets a chip. */
function toolInfo(name: string): { kind: ToolKind; label: string } {
  const tool = getTool(name);
  return tool ? { kind: tool.kind, label: tool.label } : { kind: "read", label: name.slice(0, 64) };
}

/**
 * POST /api/assistant/chat — one assistant turn as Server-Sent Events.
 * Body: `{ messages: [{role, content}...], context: { path, locale? } }` (see validate.ts).
 * Refusals before the stream opens are JSON: 503 disabled / budget_exhausted /
 * busy, 403 cross-origin, 400 invalid, 429 rate_limited. After that every
 * outcome is an event (sse.ts), and the turn is logged without message text.
 */
export async function POST(request: Request) {
  const rt = assistantRuntime();
  const { config, credits } = rt;
  if (!config.enabled || !credits.configured) return refused(503, "disabled", "The assistant is turned off right now.");
  if (!isSameOrigin(request.headers, request.headers.get("host"))) return refused(403, "forbidden", "Cross-origin request rejected");

  const body = await readJson(request, MAX_BODY_BYTES);
  if (body === undefined) return refused(400, "invalid", "The conversation is too long, or it is not JSON.");
  const parsed = parseChatRequest(body);
  if (!parsed.ok) return refused(400, "invalid", parsed.error);
  const { messages, context } = parsed.value;

  const imageCount = messages.reduce((n, m) => n + (m.images?.length ?? 0), 0);

  const session = await auth();
  const discordId = session?.user?.discordId;
  const user = discordId ? { id: discordId, name: session.user.name ?? "" } : null;

  const verdict = await checkTurnLimits(rt.counters, { userId: user?.id ?? null, ip: clientIp(request.headers) }, config.rate, Date.now(), 1 + imageCount);
  if (!verdict.ok) {
    return refused(
      429,
      "rate_limited",
      "You are sending messages too fast. Try again in a little while.",
      { retryAfterSec: verdict.retryAfterSec },
      { "Retry-After": String(verdict.retryAfterSec) },
    );
  }
  if (!(await rt.budget.allows())) return refused(503, "budget_exhausted", "The assistant has reached its limit for today. Try again tomorrow.");

  // The server the visitor is looking at comes from the page path only; the log records the one a tool acted on, if any.
  const currentGuildId = guildIdFromPath(context.path);
  const baseDeps = toolDepsFor(session);
  const target = trackTargetGuild(baseDeps);
  const deps: ToolDeps = target.deps;
  const model = streamModelFor(config, credits);
  const lastUserMessage = messages[messages.length - 1].content;

  const run = async (emit: (e: AssistantEvent) => void, signal: AbortSignal) => {
    let result: AgentResult | null = null;
    let error: ErrorCode | null = null;
    try {
      emit({ type: "meta", model: currentClaudeModel(config.model) });
      const turn = await turnContext(session, context.path, baseDeps);
      if (signal.aborted) {
        error = "aborted";
        return;
      }
      result = await runAgentTurn({
        history: messages,
        // The page's language rides along in the per-turn context, so the cached system prompt stays the same.
        context: contextMessage(context.locale ? { ...turn, language: LOCALE_INFO[context.locale].english } : turn),
        model,
        // Each call gets its own context; its emit is the stream's, which goes quiet once the client leaves.
        runTool: (name, input, toolSignal) => runTool(name, input, { user, currentGuildId, emit, signal: toolSignal }, deps),
        toolInfo,
        emit,
        signal,
        limits: config.limits,
      });
      if (!signal.aborted && result.finishReason !== "aborted") {
        emit({ type: "done", finishReason: result.finishReason, usage: result.usage });
      }
    } catch (err) {
      error = signal.aborted ? "aborted" : "upstream";
      // The error's name only: its message may carry what the visitor typed.
      console.warn("[assistant] chat turn failed:", err instanceof Error ? err.name : typeof err);
      if (!signal.aborted) {
        emit({ type: "error", code: "upstream", message: UPSTREAM_MESSAGE });
        emit({ type: "done", finishReason: "error", usage: result?.usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 } });
      }
    } finally {
      rt.gate.leave();
      writeTurnLog(
        buildTurnLog({
          result,
          error,
          path: context.path,
          // Only a server a tool targeted (the first one), never just the page's.
          guildId: target.targetGuildId(),
          user,
          secret: rt.secret,
          lastUserMessage,
          logMessages: config.logMessages,
        }),
      );
    }
  };

  // Last check before the stream: from here `run` always ends in its `finally`, which leaves the gate.
  if (!rt.gate.tryEnter()) return refused(503, "busy", "The assistant is busy. Try again in a moment.");
  return new Response(createChatStream({ requestSignal: request.signal, run }), { headers: SSE_HEADERS });
}
