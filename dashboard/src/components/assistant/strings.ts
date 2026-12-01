/**
 * Every word the assistant UI shows, in one place so the move to next-intl is
 * mechanical (spec §11). English only; the model already answers in the
 * visitor's language. Pure: no imports from the app.
 */

import type { ErrorCode } from "../../lib/assistant/sse";

export const strings = {
  title: "Bypass assistant",
  pageTitle: "AI assistant",
  pageLede: "Ask how to set up Bypass, what a command does or what Premium includes. Signed in with Discord, it can also run the player on your servers.",
  bubbleLabel: "Ask Bypass",
  closeLabel: "Close assistant",
  newChat: "New chat",
  placeholder: "Ask a question or say what to do",
  send: "Send",
  stop: "Stop",
  retry: "Try again",
  thinking: "Thinking",
  messagesLabel: "Conversation",
  suggestionsLabel: "Suggested questions",
  composerLabel: "Message to the assistant",
  you: "You",
  assistantName: "Bypass",
  unread: "new reply",
  footerNote: "AI answers can be wrong. Actions use your own permissions.",

  emptyTitle: "Ask about Bypass",
  emptyHint: "Commands, plans and setup. Signed in, I can also control the player on your servers.",
  offline: "The assistant is offline right now. The commands page has everything in the meantime.",
  offlineLink: "Open the commands page",

  signInPrompt: "Sign in with Discord to do that.",
  signInButton: "Sign in with Discord",

  confirm: "Confirm",
  cancel: "Cancel",
  expired: "Expired",
  expiresIn: "Expires in",
  confirmRunning: "Working",
  confirmDone: "Done.",
  confirmFailed: "That did not go through. Ask again.",
  confirmNetwork: "Could not reach the server. Ask again.",
  /** A Confirm card that was already used (another tab, a double click). */
  confirmHandled: "Already handled",
  cancelled: "Cancelled",

  toolRunning: "Working",
  toolOk: "Done",
  toolError: "Failed",
  /** A tool that needs the visitor to sign in first: neutral, not a failure. */
  toolSignIn: "Sign in needed",
} as const;

const ERROR_MESSAGES: Record<ErrorCode | "network", string> = {
  disabled: "The assistant is switched off right now.",
  rate_limited: "You are sending messages too fast.",
  budget_exhausted: "The assistant has reached its limit for today. Try again tomorrow.",
  busy: "The assistant is busy. Try again in a moment.",
  unavailable: "The assistant is not available right now. Try again soon.",
  timeout: "That took too long. Try again.",
  invalid: "That message could not be sent. Shorten it or start a new chat.",
  upstream: "Something went wrong on our side. Try again.",
  aborted: "The answer was interrupted. Try again.",
  network: "Could not reach the server. Check your connection and try again.",
};

/** "1 minute", "45 seconds", "3 hours": rounded up, never zero. */
export function formatWait(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "a moment";
  const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? "" : "s"}`;
  if (seconds < 60) return unit(Math.max(1, Math.ceil(seconds)), "second");
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return unit(minutes, "minute");
  return unit(Math.ceil(seconds / 3600), "hour");
}

/** The line shown for a failed turn; a rate limit says how long to wait. */
export function errorMessage(code: ErrorCode | "network", retryAfterSec?: number): string {
  const base = ERROR_MESSAGES[code];
  if (code === "rate_limited" && retryAfterSec !== undefined && Number.isFinite(retryAfterSec) && retryAfterSec >= 0) {
    return `${base} Try again in ${formatWait(retryAfterSec)}.`;
  }
  return base;
}
