/**
 * Small decisions the chat widget makes, kept out of the components so they
 * can be tested: where the bubble shows, how the status answer is read, the
 * page path sent as context, the sign-in link, the Confirm countdown, and
 * which analytics event a stream event becomes.
 *
 * Pure, and with no runtime imports beyond the open-event name (openEvent.ts):
 * the bubble loads this module on every page, so it must not pull the chat
 * code in with it.
 */

import type { TrackEvent, TrackParams } from "../../lib/analytics/track";
import type { AssistantEvent } from "../../lib/assistant/sse";

/** Same shape the server accepts for `context.path` (validate.ts). */
const CONTEXT_PATH = /^\/[\w\-/.%]{0,199}$/;

/** The page path to send as context: no query or hash, and "/" when it would fail the server's check. */
export function contextPath(path: string): string {
  const clean = path.split(/[?#]/)[0];
  return CONTEXT_PATH.test(clean) && !clean.startsWith("//") ? clean : "/";
}

/** `sessionStorage` flag: the status check said the assistant is off, so the bubble stays away until the tab closes. */
export const OFFLINE_KEY = "bypass_assistant_off";

/** Window event that opens the assistant panel from anywhere (openEvent.ts says why it lives there). */
export { ASSISTANT_OPEN_EVENT } from "./openEvent";

/** Pages that never show the bubble: the full-page chat, the owner's consoles and the login screen. */
const HIDDEN_ROOTS = ["/assistant", "/admin", "/insights", "/login"] as const;

export function isBubbleHidden(path: string): boolean {
  const clean = path.split(/[?#]/)[0];
  return HIDDEN_ROOTS.some((root) => clean === root || clean.startsWith(`${root}/`));
}

export interface AssistantStatus {
  enabled: boolean;
  signedIn: boolean;
  /** Signed in: a code for the account (a keyed hash, never the Discord id), so its chats are told apart from another's. */
  account?: string;
}

/** `GET /api/assistant/status`'s body, or null when it is not the expected shape (then nothing is assumed). */
export function parseStatus(body: unknown): AssistantStatus | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { enabled, signedIn, account } = body as Record<string, unknown>;
  if (typeof enabled !== "boolean" || typeof signedIn !== "boolean") return null;
  return { enabled, signedIn, ...(signedIn && typeof account === "string" && /^[0-9a-f]{8,64}$/.test(account) ? { account } : {}) };
}

/** The login page with a way back to where the visitor was (the login page re-checks the callback). */
export function signInHref(path: string): string {
  return `/login?callbackUrl=${encodeURIComponent(contextPath(path))}`;
}

/** "4:05" for the time left on a Confirm card; never negative. */
export function formatCountdown(msLeft: number): string {
  const total = Number.isFinite(msLeft) ? Math.max(0, Math.ceil(msLeft / 1000)) : 0;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export interface TrackCall {
  event: TrackEvent;
  params: TrackParams;
}

/** Tool calls remembered at most; a turn makes 8 at most, so this only bounds a misbehaving stream. */
const MAX_PENDING_TOOLS = 50;

/**
 * Turns stream events into analytics calls. A `tool_result` only carries the
 * call id, so the tool's name is remembered from its `tool_call`. Never
 * message text: the tool name, whether it worked, and the page path only.
 */
export function createEventTracker(): (event: AssistantEvent) => TrackCall | null {
  const names = new Map<string, string>();
  return (event) => {
    switch (event.type) {
      case "tool_call":
        if (names.size >= MAX_PENDING_TOOLS) names.clear();
        names.set(event.id, event.name);
        return null;
      case "tool_result": {
        const tool = names.get(event.id) ?? "unknown";
        names.delete(event.id);
        return { event: "assistant_action", params: { tool, ok: event.ok } };
      }
      case "navigate":
        return { event: "assistant_navigate", params: { path: contextPath(event.path) } };
      default:
        return null;
    }
  };
}
