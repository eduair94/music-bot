/**
 * What the chat window shows (`UiMessage`), what survives a page change
 * (`sessionStorage`), and what is sent back to the server each turn
 * (`buildOutgoing`).
 *
 * The server is stateless and checks every body against `parseChatRequest`,
 * so `buildOutgoing` must never produce one it refuses, however long the chat
 * has run. Pure: relative imports only, storage is passed in.
 */

import { MAX_ASSISTANT_CHARS, MAX_TOTAL_CHARS, MAX_USER_CHARS, type ChatMessage } from "../../lib/assistant/validate";

export interface ToolChip {
  id: string;
  name: string;
  label: string;
  /** `signin`: the tool needs the visitor to sign in first; neutral, not a failure. */
  state: "running" | "ok" | "error" | "signin";
  summary?: string;
}

export interface ConfirmCard {
  id: string;
  title: string;
  lines: string[];
  token: string;
  expiresAt: number;
  /** `handled`: the card was used before (another tab, a double click); this press ran nothing. */
  state: "pending" | "running" | "done" | "failed" | "cancelled" | "expired" | "handled";
  outcome?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools?: ToolChip[];
  confirms?: ConfirmCard[];
  signin?: boolean;
  /** Lines the model should see about this turn (`[confirmed: …]`), invisible in the window. */
  notes?: string[];
}

export const STORAGE_KEY = "bypass_assistant_v1";

/** Messages kept across page loads. */
export const STORED_MESSAGES = 30;

/** Messages sent with each turn (the plan's choice; the server would take up to 20). */
export const OUTGOING_MESSAGES = 10;

/** True for an assistant message with nothing to show or to send. */
export function isBlankAssistant(m: UiMessage): boolean {
  return m.role === "assistant" && m.text.trim() === "" && !m.tools?.length && !m.confirms?.length && !m.signin && !m.notes?.some((n) => n.trim() !== "");
}

// --- storage ---------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TOOL_STATES: ReadonlySet<unknown> = new Set(["running", "ok", "error", "signin"]);
const CARD_STATES: ReadonlySet<unknown> = new Set(["pending", "running", "done", "failed", "cancelled", "expired", "handled"]);

function cleanTool(v: unknown): ToolChip | null {
  if (!isRecord(v)) return null;
  const { id, name, label, state, summary } = v;
  if (typeof id !== "string" || typeof name !== "string" || typeof label !== "string" || !TOOL_STATES.has(state)) return null;
  // Nothing is in flight after a page change.
  const settled = state === "running" ? "error" : (state as ToolChip["state"]);
  return { id, name, label, state: settled, ...(typeof summary === "string" ? { summary } : {}) };
}

function cleanCard(v: unknown, now: number): ConfirmCard | null {
  if (!isRecord(v)) return null;
  const { id, title, lines, token, expiresAt, state, outcome } = v;
  if (typeof id !== "string" || typeof title !== "string" || typeof token !== "string" || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  if (!CARD_STATES.has(state)) return null;
  let settled = state as ConfirmCard["state"];
  if (settled === "running") settled = "failed";
  else if (settled === "pending" && expiresAt <= now) settled = "expired";
  return {
    id,
    title,
    lines: Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string") : [],
    token,
    expiresAt,
    state: settled,
    ...(typeof outcome === "string" ? { outcome } : {}),
  };
}

function cleanMessage(v: unknown, now: number): UiMessage | null {
  if (!isRecord(v)) return null;
  const { id, role, text, tools, confirms, signin, notes } = v;
  if (typeof id !== "string" || (role !== "user" && role !== "assistant") || typeof text !== "string") return null;
  const message: UiMessage = { id, role, text };
  if (role === "assistant") {
    if (Array.isArray(tools)) {
      const kept = tools.map(cleanTool).filter((t): t is ToolChip => t !== null);
      if (kept.length) message.tools = kept;
    }
    if (Array.isArray(confirms)) {
      const kept = confirms.map((c) => cleanCard(c, now)).filter((c): c is ConfirmCard => c !== null);
      if (kept.length) message.confirms = kept;
    }
    if (signin === true) message.signin = true;
    if (Array.isArray(notes)) {
      const kept = notes.filter((n): n is string => typeof n === "string");
      if (kept.length) message.notes = kept;
    }
  }
  return isBlankAssistant(message) ? null : message;
}

/** The saved conversation, or `[]` when there is none, it is damaged, or storage is blocked. */
export function loadHistory(storage: Pick<Storage, "getItem"> | null, now: number = Date.now()): UiMessage[] {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const messages = parsed.map((m) => cleanMessage(m, now)).filter((m): m is UiMessage => m !== null);
    return messages.slice(-STORED_MESSAGES);
  } catch {
    return [];
  }
}

/** Keeps the last 30 messages. Storage can be full, blocked or missing: that is never an error here. */
export function saveHistory(storage: Pick<Storage, "setItem"> | null, messages: UiMessage[]): void {
  try {
    const kept = messages.filter((m) => !isBlankAssistant(m)).slice(-STORED_MESSAGES);
    storage?.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // sessionStorage unavailable or over quota: the chat just does not survive a reload.
  }
}

// --- notes the model sees ----------------------------------------------------

/** What happened to a Confirm card, in the words the model reads in the next turn. Empty while it is undecided. */
export function confirmNote(card: ConfirmCard): string {
  const detail = card.outcome ? ` — ${card.outcome}` : "";
  switch (card.state) {
    case "done":
      return `[confirmed: ${card.title}${detail}]`;
    case "cancelled":
      return `[cancelled: ${card.title}]`;
    case "failed":
      return `[failed: ${card.title}${detail}]`;
    case "expired":
      return `[expired: ${card.title}]`;
    case "handled":
      // Not "confirmed": this press ran nothing, and what the first one did is not known here.
      return `[already handled: ${card.title}]`;
    default:
      return "";
  }
}

// --- outgoing body -----------------------------------------------------------

/** First `max` characters, without leaving half of a surrogate pair at the cut. */
export function cutEnd(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = max;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return s.slice(0, end);
}

/** Last `max` characters, without leaving half of a surrogate pair at the cut. */
function cutStart(s: string, max: number): string {
  if (s.length <= max) return s;
  let start = s.length - max;
  const first = s.charCodeAt(start);
  if (first >= 0xdc00 && first <= 0xdfff) start++;
  return s.slice(start);
}

/** Text then notes, at most `max` characters; the text gives way so the notes always arrive. */
function composeAssistant(text: string, notes: string, max: number): string {
  if (!notes) return text.length > max ? `${cutEnd(text, max - 1)}…` : text;
  const joined = text ? `${text} ${notes}` : notes;
  if (joined.length <= max) return joined;
  const room = max - notes.length - 2; // a space and the ellipsis
  if (text && room >= 20) return `${cutEnd(text, room)}… ${notes}`;
  return cutEnd(notes, max);
}

interface Entry {
  role: "user" | "assistant";
  text: string;
  notes: string;
}

/**
 * The history for the next request. Callers append the new user message
 * first. Assistant messages with nothing to say are dropped (the Messages API
 * refuses empty text), neighbours of the same role are merged, the window is
 * the last 10 messages and starts and ends with a user message. Every text is
 * cut to the server's caps, so the result always passes `parseChatRequest`.
 */
export function buildOutgoing(messages: UiMessage[]): ChatMessage[] {
  const entries: Entry[] = [];
  for (const m of messages) {
    const text = m.text.trim();
    const notes = (m.notes ?? []).map((n) => n.trim()).filter(Boolean).join(" ");
    if (m.role === "user" ? text === "" : text === "" && notes === "") continue;
    const entry: Entry = { role: m.role, text, notes: m.role === "assistant" ? notes : "" };
    const prev = entries[entries.length - 1];
    if (prev && prev.role === entry.role) {
      const sep = entry.role === "user" ? "\n" : " ";
      prev.text = prev.text && entry.text ? `${prev.text}${sep}${entry.text}` : prev.text || entry.text;
      prev.notes = prev.notes && entry.notes ? `${prev.notes} ${entry.notes}` : prev.notes || entry.notes;
    } else {
      entries.push(entry);
    }
  }

  while (entries.length && entries[0].role === "assistant") entries.shift();
  while (entries.length && entries[entries.length - 1].role === "assistant") entries.pop();

  const windowed = entries.slice(-OUTGOING_MESSAGES);
  // Roles alternate, so a window of 10 that ends on a user message starts on an assistant one.
  while (windowed.length && windowed[0].role === "assistant") windowed.shift();

  const out: ChatMessage[] = windowed.map((e) =>
    e.role === "user"
      ? { role: "user", content: e.text.length > MAX_USER_CHARS ? `…${cutStart(e.text, MAX_USER_CHARS - 1)}` : e.text }
      : { role: "assistant", content: composeAssistant(e.text, e.notes, MAX_ASSISTANT_CHARS) },
  );

  const total = () => out.reduce((n, m) => n + m.content.length, 0);
  // Drop the oldest user/assistant pair, so the window still starts with a user message.
  while (out.length > 1 && total() > MAX_TOTAL_CHARS) out.splice(0, 2);
  return out;
}
