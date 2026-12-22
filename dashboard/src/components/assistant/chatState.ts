/**
 * The chat hook's state changes as small pure functions, so they can be
 * tested without a browser: folding a stream event into the message list,
 * settling what an interrupted turn left behind, Confirm-card updates, and
 * reading failures. No React, no DOM, relative imports only.
 */

import type { AssistantEvent, ErrorCode } from "../../lib/assistant/sse";
import { cutEnd, isBlankAssistant, type ConfirmCard, type ToolChip, type UiMessage } from "./history";

let counter = 0;

/** A message or card id, unique within the page. `randomUUID` needs a secure context, so there is a fallback. */
export function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  counter += 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Lives in widget.ts so the bubble can use it without loading the chat code.
export { contextPath } from "./widget";

// --- stream events ---------------------------------------------------------

/** Applies `change` to the last message when it is the assistant's; the same array comes back when nothing changed. */
function updateLast(messages: UiMessage[], change: (m: UiMessage) => UiMessage): UiMessage[] {
  const i = messages.length - 1;
  const last = messages[i];
  if (!last || last.role !== "assistant") return messages;
  const next = change(last);
  return next === last ? messages : [...messages.slice(0, i), next];
}

/**
 * Folds one stream event into the message list (text, tool chips, Confirm
 * cards, the sign-in flag). Events that change nothing visible (`meta`,
 * `navigate`, `done`, `error`) return the list untouched; the hook handles those.
 */
export function applyEvent(messages: UiMessage[], event: AssistantEvent): UiMessage[] {
  switch (event.type) {
    case "text":
      return event.delta === "" ? messages : updateLast(messages, (m) => ({ ...m, text: m.text + event.delta }));
    case "tool_call":
      return updateLast(messages, (m) =>
        m.tools?.some((t) => t.id === event.id) ? m : { ...m, tools: [...(m.tools ?? []), { id: event.id, name: event.name, label: event.label, state: "running" }] },
      );
    case "tool_result":
      return updateLast(messages, (m) => {
        if (!m.tools?.some((t) => t.id === event.id)) return m;
        const state: ToolChip["state"] = event.ok ? "ok" : event.signIn ? "signin" : "error";
        return { ...m, tools: m.tools.map((t) => (t.id === event.id ? { ...t, state, summary: event.summary } : t)) };
      });
    case "confirm":
      return updateLast(messages, (m) =>
        m.confirms?.some((c) => c.id === event.id)
          ? m
          : { ...m, confirms: [...(m.confirms ?? []), { id: event.id, title: event.title, lines: event.lines, token: event.token, expiresAt: event.expiresAt, state: "pending" }] },
      );
    case "signin":
      return updateLast(messages, (m) => (m.signin ? m : { ...m, signin: true }));
    default:
      return messages;
  }
}

/** A tool chip still spinning when the turn ends will never resolve: show it as failed. */
export function settleRunning(messages: UiMessage[]): UiMessage[] {
  let changed = false;
  const next = messages.map((m) => {
    if (!m.tools?.some((t) => t.state === "running")) return m;
    changed = true;
    return { ...m, tools: m.tools.map((t) => (t.state === "running" ? { ...t, state: "error" as const } : t)) };
  });
  return changed ? next : messages;
}

/** An empty assistant message at the end (a turn that failed before saying anything) is not worth showing. */
export function dropBlankTail(messages: UiMessage[]): UiMessage[] {
  const last = messages[messages.length - 1];
  return last && isBlankAssistant(last) ? messages.slice(0, -1) : messages;
}

/** The history to run a failed turn again from: everything up to and including the last user message. */
export function prepareRetry(messages: UiMessage[]): UiMessage[] | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return messages.slice(0, i + 1);
  }
  return null;
}

/**
 * The answer a retry starts from. What the cut attempt already did stays on
 * it: tools that ran and cards that were pressed are facts, and dropping them
 * would hide from the visitor, and from the model, that they happened.
 */
export function retryAnswer(previous: UiMessage | undefined, id: string, at: number): UiMessage {
  const tools = previous?.tools?.filter((t) => t.state === "ok") ?? [];
  const confirms = previous?.confirms?.filter((c) => c.state !== "pending" && c.state !== "expired") ?? [];
  return {
    id,
    role: "assistant",
    text: "",
    at,
    ...(tools.length ? { tools } : {}),
    ...(confirms.length ? { confirms, notes: previous?.notes } : {}),
  };
}

/** What the model is told when a question is asked again after its answer was cut: which tools already ran, so no action runs twice. */
export function alreadyRanNote(answer: UiMessage | undefined): string {
  const done = [
    ...(answer?.tools ?? []).filter((t) => t.state === "ok").map((t) => t.label),
    ...(answer?.confirms ?? []).filter((c) => c.state === "done" || c.state === "unknown").map((c) => c.title),
  ];
  if (done.length === 0) return "";
  return cutEnd(`[An earlier attempt at this was cut off after these ran: ${done.join("; ")}. Do not run those actions again; looking things up again is fine.]`, 400);
}

// --- Confirm cards ---------------------------------------------------------

export function findCard(messages: UiMessage[], messageId: string, cardId: string): ConfirmCard | null {
  return messages.find((m) => m.id === messageId)?.confirms?.find((c) => c.id === cardId) ?? null;
}

export function patchCard(messages: UiMessage[], messageId: string, cardId: string, patch: Partial<Omit<ConfirmCard, "id">>): UiMessage[] {
  if (!findCard(messages, messageId, cardId)) return messages;
  return messages.map((m) => (m.id === messageId ? { ...m, confirms: m.confirms?.map((c) => (c.id === cardId ? { ...c, ...patch } : c)) } : m));
}

/** Adds a line the model will see on the next turn to a message; empty notes and unknown messages change nothing. */
export function addNote(messages: UiMessage[], messageId: string, note: string): UiMessage[] {
  if (note.trim() === "" || !messages.some((m) => m.id === messageId)) return messages;
  return messages.map((m) => (m.id === messageId ? { ...m, notes: [...(m.notes ?? []), note] } : m));
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Longest server message shown on a card (and echoed to the model in the note). */
const MAX_OUTCOME_CHARS = 300;

/**
 * What a Confirm POST's answer means for the card. 409 is "Already confirmed."
 * (the same card used twice, e.g. in two tabs or a double click): this press
 * ran nothing and the first one's outcome is not known here, so the card says
 * "Already handled", never "done".
 */
export function confirmOutcome(
  status: number,
  body: unknown,
  /** The card's line when the server sent none (assistant.confirmDone / confirmFailed, in the page's language). */
  fallback: { done: string; failed: string },
): { state: "done" | "failed" | "expired" | "handled"; outcome?: string } {
  const record = isRecord(body) ? body : {};
  const text = typeof record.message === "string" ? record.message.trim() : "";
  const message = text ? cutEnd(text, MAX_OUTCOME_CHARS) : undefined;
  if (status === 200 && record.ok === true) return { state: "done", outcome: message ?? fallback.done };
  if (status === 409) return { state: "handled" };
  if (record.error === "expired") return { state: "expired", ...(message ? { outcome: message } : {}) };
  return { state: "failed", outcome: message ?? fallback.failed };
}

// --- failures --------------------------------------------------------------

const KNOWN_CODES: Record<ErrorCode, true> = {
  disabled: true,
  rate_limited: true,
  budget_exhausted: true,
  busy: true,
  unavailable: true,
  timeout: true,
  invalid: true,
  upstream: true,
  aborted: true,
};

/**
 * The error code for a chat request the server refused before the stream
 * opened. The body is JSON `{ error, message?, retryAfterSec? }` from the
 * route; a proxy's HTML page or a code this client does not know falls back to
 * the status. Message text is never read: the copy lives in messages/en/assistant.json.
 */
export function httpFailure(status: number, body: unknown, retryAfterHeader: string | null): { code: ErrorCode; retryAfterSec?: number } {
  const record = isRecord(body) ? body : {};
  const raw = record.error;
  let code: ErrorCode;
  if (typeof raw === "string" && Object.hasOwn(KNOWN_CODES, raw)) code = raw as ErrorCode;
  else if (status === 429) code = "rate_limited";
  else if (status === 503 || status === 403) code = "unavailable";
  else if (status === 400 || status === 413) code = "invalid";
  else code = "upstream";

  let retryAfterSec: number | undefined;
  if (typeof record.retryAfterSec === "number" && Number.isFinite(record.retryAfterSec) && record.retryAfterSec >= 0) {
    retryAfterSec = record.retryAfterSec;
  } else if (retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())) {
    retryAfterSec = Number(retryAfterHeader);
  }
  return retryAfterSec === undefined ? { code } : { code, retryAfterSec };
}
