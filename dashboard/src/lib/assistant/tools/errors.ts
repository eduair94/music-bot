/**
 * The shared ways a tool says "no": plain, short sentences the model can relay.
 *
 * Pure: `GuildAccessError` (thrown by `resolveGuildAccess`) is matched by
 * shape, never imported, because guild-access is server-only.
 */

import type { ToolResult } from "./types";

export function invalid(summary: string): ToolResult {
  return { ok: false, error: "invalid", summary };
}

export function deniedResult(reason: string): ToolResult {
  return { ok: false, error: "not_allowed", summary: `Not allowed: ${reason}` };
}

/**
 * The bot did not pick a player command up in time. The dashboard leaves it
 * pending (and drops it after 5 minutes), so it may run late or never: never
 * a success.
 */
export function botOfflineResult(summary = "Bypass did not answer; the command is waiting and may not run."): ToolResult {
  return { ok: false, error: "bot_offline", summary };
}

interface AccessErrorShape {
  status: number;
  message: string;
  details?: Record<string, unknown>;
}

function isAccessError(error: unknown): error is AccessErrorShape {
  if (typeof error !== "object" || error === null) return false;
  const e = error as Record<string, unknown>;
  return typeof e.status === "number" && typeof e.message === "string";
}

/**
 * Turns what `resolveAccess` throws into a result. Anything that is not a
 * known access error is rethrown so `runTool` reports it as a failure.
 */
export function accessErrorResult(error: unknown): ToolResult {
  if (!isAccessError(error)) throw error;
  switch (error.status) {
    case 401:
      return { ok: false, error: "sign_in_required", summary: "The visitor needs to sign in with Discord first." };
    case 403:
      return { ok: false, error: "not_in_server", summary: "You are not a member of this server" };
    case 404: {
      if (error.details?.code === "bot_missing") {
        return {
          ok: false,
          error: "not_in_server",
          summary: "Bypass is not in this server",
          data: { inviteUrl: error.details.inviteUrl },
        };
      }
      return { ok: false, error: "not_found", summary: "That server was not found." };
    }
    case 503:
      return { ok: false, error: "failed", summary: error.message };
    default:
      throw error;
  }
}
