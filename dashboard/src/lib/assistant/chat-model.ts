/**
 * A saved assistant chat: its shape, its limits, how untrusted copies are
 * cleaned, and how two copies of the same chat become one.
 *
 * The browser (components/assistant) and the server (chat-service.ts) both
 * use this module, so a chat means the same in localStorage, on the wire and
 * in Mongo. Pure: relative imports only, no `server-only`, no DOM.
 *
 * Why merging works: a question never changes once asked, and its answer's id
 * is derived from it (`answerId`), so a chat is a set of turns. Two copies are
 * joined by id, the later `at` wins for the same message, and the turns are
 * put in the order they were asked. The result is the same whichever copy
 * comes first, so tabs and devices can save in any order.
 */

import { MAX_IMAGE_SIDE, MAX_IMAGES_PER_MESSAGE, type ImageRef } from "./images";
import { MAX_USER_CHARS } from "./validate";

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
  /** Only while the page that received the card is open: a token is never written to storage or sent to be saved. */
  token?: string;
  expiresAt: number;
  /**
   * `handled`: the card was used before (another tab, a double click); this press ran nothing.
   * `unknown`: Confirm was sent and its answer never arrived (a reload, a timeout); it may have run.
   */
  state: "pending" | "running" | "done" | "failed" | "cancelled" | "expired" | "handled" | "unknown";
  outcome?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** What the visitor attached to a question. Only the references: the pictures stay in the browser they were sent from. */
  images?: ImageRef[];
  tools?: ToolChip[];
  confirms?: ConfirmCard[];
  signin?: boolean;
  /** Lines the model should see about this turn (`[confirmed: …]`), invisible in the window. */
  notes?: string[];
  /** When this message last changed (ms). A question's never changes, so it also orders the turns. */
  at?: number;
  /** The answer stopped before its end (reload, connection, time limit). */
  cut?: true;
}

export interface Chat {
  id: string;
  /** From the first question until the visitor renames it. */
  title: string;
  /** When the visitor last renamed it (ms); 0 = never, the title came from the first question. */
  titleAt: number;
  createdAt: number;
  /** The last message's time; renaming does not move a chat up the list. */
  updatedAt: number;
  messages: UiMessage[];
}

// --- limits ------------------------------------------------------------------

/** Chats kept per browser and per account; the oldest go first. With MAX_CHAT_CHARS the worst case is ~2M characters, under half of localStorage's 5M. */
export const MAX_CHATS = 50;
/** Longest saved chat (the oldest turns go first). A long real one is ~10 000: answers are ~1 000 tokens at most per round. */
export const MAX_CHAT_CHARS = 40_000;
/** 100 questions with their answers; the model only ever reads the last 10 messages. */
export const MAX_CHAT_MESSAGES = 200;
/** A chat nobody touched for this long is deleted, in the browser and in the account. Tombstones live as long, so no older copy can outlive one. */
export const CHAT_TTL_MS = 180 * 24 * 60 * 60 * 1000;
export const MAX_TITLE_CHARS = 80;
/** Where a title made from a question is cut. */
const AUTO_TITLE_CHARS = 60;

const MAX_ANSWER_CHARS = 20_000;
const MAX_ID_CHARS = 80;
const MAX_TOOLS = 24;
const MAX_CARDS = 8;
const MAX_LINES = 40;
const MAX_LINE_CHARS = 400;
const MAX_NOTES = 16;
const MAX_NOTE_CHARS = 800;
/** A clock this far ahead of ours is wrong, and would win every merge. */
const MAX_AHEAD_MS = 5 * 60 * 1000;

/** What a chat id may look like: `newId()`'s two formats. No `$`, no dot, so it is never a query operator or a path. */
const CHAT_ID = /^[A-Za-z0-9-]{8,64}$/;

export function isChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID.test(value);
}

// --- small helpers -------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** First `max` characters, without leaving half of a surrogate pair at the cut. */
export function cutEnd(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = max;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return s.slice(0, end);
}

/** True for an assistant message with nothing to show or to send. */
export function isBlankAssistant(m: UiMessage): boolean {
  return m.role === "assistant" && m.text.trim() === "" && !m.tools?.length && !m.confirms?.length && !m.signin && !m.notes?.some((n) => n.trim() !== "");
}

/** The one answer a question can have. */
export const answerId = (questionId: string): string => `${questionId}:a`;

/** The first question as a title: one line, cut at a word. */
export function titleFrom(messages: UiMessage[]): string {
  const text = (messages.find((m) => m.role === "user")?.text ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= AUTO_TITLE_CHARS) return text;
  const head = cutEnd(text, AUTO_TITLE_CHARS - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > AUTO_TITLE_CHARS / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** A name the visitor typed, or null when there is nothing in it. */
export function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return cutEnd(value.replace(/\s+/g, " ").trim(), MAX_TITLE_CHARS).trim() || null;
}

const byActivity = (a: Pick<Chat, "id" | "updatedAt">, b: Pick<Chat, "id" | "updatedAt">) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1);

/** Newest activity first. */
export function sortChats<T extends Pick<Chat, "id" | "updatedAt">>(chats: Iterable<T>): T[] {
  return [...chats].sort(byActivity);
}

export const isStale = (chat: Pick<Chat, "updatedAt">, now: number): boolean => now - chat.updatedAt > CHAT_TTL_MS;

// --- cleaning --------------------------------------------------------------------

const TOOL_STATES: ReadonlySet<unknown> = new Set(["running", "ok", "error", "signin"]);
const CARD_STATES: ReadonlySet<unknown> = new Set(["pending", "running", "done", "failed", "cancelled", "expired", "handled", "unknown"]);

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS + 2;

function time(v: unknown, now: number): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), now + MAX_AHEAD_MS) : undefined;
}

function cleanTool(v: unknown): ToolChip | null {
  if (!isRecord(v)) return null;
  const { id, name, label, state, summary } = v;
  if (!isId(id) || typeof name !== "string" || typeof label !== "string" || !TOOL_STATES.has(state)) return null;
  // Nothing is in flight in a saved copy.
  const settled = state === "running" ? "error" : (state as ToolChip["state"]);
  return {
    id,
    name: cutEnd(name, MAX_ID_CHARS),
    label: cutEnd(label, MAX_LINE_CHARS),
    state: settled,
    ...(typeof summary === "string" ? { summary: cutEnd(summary, MAX_LINE_CHARS) } : {}),
  };
}

/** A saved card can be read but never pressed: its token is dropped, and one still waiting has expired. */
function cleanCard(v: unknown): ConfirmCard | null {
  if (!isRecord(v)) return null;
  const { id, title, lines, expiresAt, state, outcome } = v;
  if (!isId(id) || typeof title !== "string" || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  if (!CARD_STATES.has(state)) return null;
  let settled = state as ConfirmCard["state"];
  if (settled === "running") settled = "unknown";
  else if (settled === "pending") settled = "expired";
  return {
    id,
    title: cutEnd(title, MAX_LINE_CHARS),
    lines: Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string").slice(0, MAX_LINES).map((l) => cutEnd(l, MAX_LINE_CHARS)) : [],
    expiresAt,
    state: settled,
    ...(typeof outcome === "string" ? { outcome: cutEnd(outcome, MAX_LINE_CHARS) } : {}),
  };
}

function cleanImage(v: unknown): ImageRef | null {
  if (!isRecord(v) || !isChatId(v.id)) return null;
  const side = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_IMAGE_SIDE;
  return side(v.w) && side(v.h) ? { id: v.id, w: v.w, h: v.h } : null;
}

/** One message from an untrusted copy: known fields only, every text bounded; null when it is not a message. */
export function cleanMessage(v: unknown, now: number): UiMessage | null {
  if (!isRecord(v)) return null;
  const { id, role, text, tools, confirms, signin, notes, cut } = v;
  if (!isId(id) || (role !== "user" && role !== "assistant") || typeof text !== "string") return null;
  const at = time(v.at, now);
  const message: UiMessage = { id, role, text: cutEnd(text, role === "user" ? MAX_USER_CHARS : MAX_ANSWER_CHARS), ...(at !== undefined ? { at } : {}) };
  if (role === "user") {
    if (message.text.trim() === "") return null;
    const images = Array.isArray(v.images) ? v.images.slice(0, MAX_IMAGES_PER_MESSAGE).map(cleanImage).filter((i): i is ImageRef => i !== null) : [];
    return images.length ? { ...message, images } : message;
  }
  if (Array.isArray(tools)) {
    const kept = tools.slice(0, MAX_TOOLS).map(cleanTool).filter((t): t is ToolChip => t !== null);
    if (kept.length) message.tools = kept;
  }
  if (Array.isArray(confirms)) {
    const kept = confirms.slice(0, MAX_CARDS).map(cleanCard).filter((c): c is ConfirmCard => c !== null);
    if (kept.length) message.confirms = kept;
  }
  if (signin === true) message.signin = true;
  if (cut === true) message.cut = true;
  if (Array.isArray(notes)) {
    const kept = notes.filter((n): n is string => typeof n === "string").slice(-MAX_NOTES).map((n) => cutEnd(n, MAX_NOTE_CHARS));
    if (kept.length) message.notes = kept;
  }
  return isBlankAssistant(message) ? null : message;
}

const sizeOf = (m: UiMessage): number =>
  m.text.length +
  (m.tools ?? []).reduce((n, t) => n + t.label.length + (t.summary?.length ?? 0), 0) +
  (m.confirms ?? []).reduce((n, c) => n + c.title.length + (c.outcome?.length ?? 0) + c.lines.reduce((l, line) => l + line.length, 0), 0) +
  (m.notes ?? []).reduce((n, note) => n + note.length, 0);

/** Drops the oldest turns until the chat fits; the last turn always stays. */
function capTurns(turns: UiMessage[][]): UiMessage[] {
  let messages = 0;
  let chars = 0;
  let from = turns.length;
  while (from > 0) {
    const turn = turns[from - 1];
    messages += turn.length;
    chars += turn.reduce((n, m) => n + sizeOf(m), 0);
    if (from < turns.length && (messages > MAX_CHAT_MESSAGES || chars > MAX_CHAT_CHARS)) break;
    from--;
  }
  return turns.slice(from).flat();
}

/** Questions in the order they were asked, each followed by its answer; an answer without its question is dropped. */
function inOrder(byId: Map<string, UiMessage>): UiMessage[] {
  const questions = [...byId.values()].filter((m) => m.role === "user");
  questions.sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : 1));
  return capTurns(
    questions.map((q) => {
      const answer = byId.get(answerId(q.id));
      return answer?.role === "assistant" ? [q, answer] : [q];
    }),
  );
}

/** A chat from storage, the network or a request body; null when it is not one or has no question in it. */
export function parseChat(v: unknown, now: number): Chat | null {
  if (!isRecord(v) || !isChatId(v.id) || !Array.isArray(v.messages)) return null;
  const byId = new Map<string, UiMessage>();
  // Twice the cap is already nonsense: no reason to walk more.
  for (const raw of v.messages.slice(-2 * MAX_CHAT_MESSAGES)) {
    const m = cleanMessage(raw, now);
    if (m) byId.set(m.id, m);
  }
  const messages = inOrder(byId);
  if (messages.length === 0) return null;
  const last = Math.max(...messages.map((m) => m.at ?? 0));
  const updatedAt = time(v.updatedAt, now) || last || now;
  return {
    id: v.id,
    title: cleanTitle(v.title) ?? titleFrom(messages),
    titleAt: time(v.titleAt, now) ?? 0,
    createdAt: Math.min(time(v.createdAt, now) ?? updatedAt, updatedAt),
    updatedAt,
    messages,
  };
}

/** The chat as it may leave this page (storage, the account): cleaned, so no confirm token, nothing "running". */
export function toSaved(chat: Chat, now: number): Chat | null {
  return parseChat(chat, now);
}

// --- merging -----------------------------------------------------------------------

/**
 * Two copies of one chat as one. For the same message the later `at` wins; on
 * a tie the first argument's copy stays, so a page keeps its live Confirm
 * cards when it reads its own save back.
 */
export function mergeChats(a: Chat, b: Chat): Chat {
  const byId = new Map<string, UiMessage>();
  for (const m of a.messages) byId.set(m.id, m);
  for (const m of b.messages) {
    const mine = byId.get(m.id);
    if (!mine || (m.at ?? 0) > (mine.at ?? 0)) byId.set(m.id, m);
  }
  const messages = inOrder(byId);
  const named = b.titleAt > a.titleAt ? b : a;
  return {
    id: a.id,
    // Without a rename the first question names the chat; the copy that began earlier has it.
    title: named.titleAt > 0 ? named.title : (a.createdAt <= b.createdAt ? a.title : b.title) || titleFrom(messages),
    titleAt: named.titleAt,
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    messages,
  };
}
