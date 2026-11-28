/**
 * One log document per assistant turn (Mongo `siteassistantlogs`, 30 days).
 *
 * Privacy by construction: the Discord id is stored only as a keyed hash, tool
 * calls only as name / kind / outcome / time, and message text never, unless
 * `ASSISTANT_LOG_MESSAGES=true`, and then only the visitor's last message,
 * redacted and cut to 500 characters.
 *
 * Pure: Node `crypto` only, no `server-only`, no `@/` imports.
 */

import { createHmac } from "node:crypto";
import type { AgentResult, ToolLog } from "./agent";
import type { ErrorCode, FinishReason } from "./sse";
import type { ToolDeps } from "./tools/types";

export interface TurnLog {
  ts: Date;
  signedIn: boolean;
  userHash: string | null;
  path: string;
  guildId: string | null;
  tools: ToolLog[];
  rounds: number;
  model: string;
  usage: AgentResult["usage"];
  costUsd: number;
  finishReason: FinishReason;
  error: ErrorCode | null;
  message?: string;
}

const MAX_MESSAGE_CHARS = 500;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** 8 or more digits, also when grouped by single spaces or dashes ("4111 1111 1111 1111"). */
const LONG_NUMBER = /\d(?:[ -]?\d){7,}/g;

/** HMAC-SHA256 of the Discord id keyed with the app secret, first 16 hex characters. */
export function userHash(discordId: string, secret: string): string {
  return createHmac("sha256", secret).update(discordId).digest("hex").slice(0, 16);
}

/** Emails become "[email]", long numbers "[number]", then the text is cut to 500 characters. */
export function redactMessage(text: string): string {
  // Redact before cutting, so a cut can never leave the unredacted head of a number behind.
  const redacted = text.replace(EMAIL, "[email]").replace(LONG_NUMBER, "[number]");
  let cut = redacted.slice(0, MAX_MESSAGE_CHARS);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/** A turn that never reached the agent ends the way its error says. */
function finishFor(error: ErrorCode | null): FinishReason {
  if (error === "aborted") return "aborted";
  if (error === "timeout") return "timeout";
  return "error";
}

export function buildTurnLog(input: {
  result: AgentResult | null;
  error: ErrorCode | null;
  path: string;
  guildId: string | null;
  user: { id: string } | null;
  secret: string;
  lastUserMessage: string;
  logMessages: boolean;
  now?: Date;
}): TurnLog {
  const { result } = input;
  const error = input.error ?? result?.errorCode ?? null;
  const log: TurnLog = {
    ts: input.now ?? new Date(),
    signedIn: input.user !== null,
    userHash: input.user ? userHash(input.user.id, input.secret) : null,
    path: input.path,
    guildId: input.guildId,
    tools: result ? result.tools.map((t) => ({ ...t })) : [],
    rounds: result?.rounds ?? 0,
    model: result?.model ?? "",
    usage: result ? { ...result.usage } : { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
    costUsd: result?.costUsd ?? 0,
    finishReason: result?.finishReason ?? finishFor(error),
    error,
  };
  if (input.logMessages) log.message = redactMessage(input.lastUserMessage);
  return log;
}

/**
 * Wraps the tool dependencies so the turn log can say which server the turn
 * acted on (privacy page: "the server an action was for"): the first server
 * any tool resolved access to, or null when no tool targeted one. The page's
 * server is not logged on its own.
 */
export function trackTargetGuild(deps: ToolDeps): { deps: ToolDeps; targetGuildId(): string | null } {
  let first: string | null = null;
  return {
    deps: {
      ...deps,
      resolveAccess: (guildId) => {
        first ??= guildId;
        return deps.resolveAccess(guildId);
      },
    },
    targetGuildId: () => first,
  };
}
