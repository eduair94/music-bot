/**
 * The assistant UI's copy lives in messages/en/assistant.json (next-intl
 * namespace `assistant`). What stays here is the logic around it: which error
 * line a failed turn shows and how long a rate limit asks the visitor to wait.
 * Pure: no imports from the app.
 */

import type { ErrorCode } from "../../lib/assistant/sse";

/** Every failure the chat can show; each has a line under `assistant.errors.<code>`. */
export const ERROR_CODES = [
  "disabled",
  "rate_limited",
  "budget_exhausted",
  "busy",
  "unavailable",
  "timeout",
  "invalid",
  "upstream",
  "aborted",
  "network",
  "other_tab",
] as const satisfies readonly (ErrorCode | "network" | "other_tab")[];

export interface Wait {
  unit: "second" | "minute" | "hour";
  count: number;
}

/** 1 minute, 45 seconds, 3 hours: rounded up, never zero; null when `seconds` is not a usable delay. */
export function waitFor(seconds: number): Wait | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return { unit: "second", count: Math.max(1, Math.ceil(seconds)) };
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return { unit: "minute", count: minutes };
  return { unit: "hour", count: Math.ceil(seconds / 3600) };
}

/** The wait to add to a failed turn's line: only a rate limit with a known delay says how long. */
export function errorWait(code: (typeof ERROR_CODES)[number], retryAfterSec?: number): Wait | null {
  if (code !== "rate_limited" || retryAfterSec === undefined) return null;
  return waitFor(retryAfterSec);
}
