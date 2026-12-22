/**
 * What is sent back to the server each turn (`buildOutgoing`), the notes the
 * model reads about Confirm cards, and the one conversation older versions
 * kept in `sessionStorage` (`loadLegacyHistory`). The message shapes and the
 * saved chats live in lib/assistant/chat-model.ts.
 *
 * The server is stateless and checks every body against `parseChatRequest`,
 * so `buildOutgoing` must never produce one it refuses, however long the chat
 * has run. Pure: relative imports only, storage is passed in.
 */

import { answerId, cleanMessage, cutEnd, type ConfirmCard, type UiMessage } from "../../lib/assistant/chat-model";
import type { ImageRef } from "../../lib/assistant/images";
import { MAX_ASSISTANT_CHARS, MAX_TOTAL_CHARS, MAX_USER_CHARS } from "../../lib/assistant/validate";
import { IMAGE_NOTES_CHARS, type OutgoingMessage } from "./outgoingImages";

export { cutEnd, isBlankAssistant } from "../../lib/assistant/chat-model";
export type { ConfirmCard, ToolChip, UiMessage } from "../../lib/assistant/chat-model";

/** Messages sent with each turn (the plan's choice; the server would take up to 20). */
export const OUTGOING_MESSAGES = 10;

// --- the single conversation of older versions ---------------------------------

export const LEGACY_KEY = "bypass_assistant_v1";

/**
 * The conversation an older version left in this tab, ready to become the
 * first saved chat: answers get the id of their question (`answerId`) and
 * every message a time, in order, ending at `now`. `[]` when there is none, it
 * is damaged, or storage is blocked.
 */
export function loadLegacyHistory(storage: Pick<Storage, "getItem"> | null, now: number = Date.now()): UiMessage[] {
  try {
    const raw = storage?.getItem(LEGACY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const messages = parsed.map((m) => cleanMessage(m, now)).filter((m): m is UiMessage => m !== null);
    let question: string | null = null;
    return messages.flatMap((m, i) => {
      const at = now - (messages.length - i);
      if (m.role === "user") {
        question = m.id;
        return [{ ...m, at }];
      }
      return question === null ? [] : [{ ...m, id: answerId(question), at }];
    });
  } catch {
    return [];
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
    case "unknown":
      return `[confirm sent, result unknown: ${card.title}]`;
    default:
      return "";
  }
}

// --- outgoing body -----------------------------------------------------------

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

/** A message's notes, plus one for each card a reload left undecided (nothing else told the model about those). */
function notesOf(m: UiMessage): string {
  const notes = (m.notes ?? []).map((n) => n.trim()).filter(Boolean);
  for (const card of m.confirms ?? []) {
    if ((card.state === "expired" || card.state === "unknown") && !notes.some((n) => n.includes(card.title))) notes.push(confirmNote(card));
  }
  return notes.join(" ");
}

interface Entry {
  role: "user" | "assistant";
  text: string;
  notes: string;
  images: ImageRef[];
}

/**
 * The history for the next request. Callers append the new user message
 * first. Assistant messages with nothing to say are dropped (the Messages API
 * refuses empty text), neighbours of the same role are merged, the window is
 * the last 10 messages and starts and ends with a user message. Every text is
 * cut to the server's caps, so the result always passes `parseChatRequest`.
 * `note` is added to the question being asked (chatState's `alreadyRanNote`).
 * Images are still references here; outgoingImages.ts loads them.
 */
export function buildOutgoing(messages: UiMessage[], note = ""): OutgoingMessage[] {
  const entries: Entry[] = [];
  for (const m of messages) {
    const text = m.text.trim();
    const notes = notesOf(m);
    if (m.role === "user" ? text === "" : text === "" && notes === "") continue;
    const entry: Entry = { role: m.role, text, notes: m.role === "assistant" ? notes : "", images: m.images ?? [] };
    const prev = entries[entries.length - 1];
    if (prev && prev.role === entry.role) {
      const sep = entry.role === "user" ? "\n" : " ";
      prev.text = prev.text && entry.text ? `${prev.text}${sep}${entry.text}` : prev.text || entry.text;
      prev.images = [...prev.images, ...entry.images];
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

  const out: OutgoingMessage[] = windowed.map((e) =>
    e.role === "user"
      ? { role: "user", content: e.text.length > MAX_USER_CHARS ? `…${cutStart(e.text, MAX_USER_CHARS - 1)}` : e.text, ...(e.images.length ? { images: e.images } : {}) }
      : { role: "assistant", content: composeAssistant(e.text, e.notes, MAX_ASSISTANT_CHARS) },
  );

  const question = out[out.length - 1];
  if (question && note) question.content = `${cutEnd(question.content, MAX_USER_CHARS - note.length - 1)} ${note}`;

  const limit = MAX_TOTAL_CHARS - (out.some((m) => m.images) ? IMAGE_NOTES_CHARS : 0);
  const total = () => out.reduce((n, m) => n + m.content.length, 0);
  // Drop the oldest user/assistant pair, so the window still starts with a user message.
  while (out.length > 1 && total() > limit) out.splice(0, 2);
  return out;
}
