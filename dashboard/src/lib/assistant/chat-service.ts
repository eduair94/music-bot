/**
 * The assistant chats saved in a member's account: list, read, save, delete.
 *
 * Every call takes the signed-in member's Discord id from the session and
 * every query carries it, so another member's chat is simply not found. Ids
 * and bodies come from the browser: an id must match `isChatId` and a body is
 * rebuilt field by field by `parseChat` before it gets near the database.
 *
 * A save is a merge, not an overwrite, so two devices (or tabs) with the same
 * chat never lose each other's turns; `rev` catches two saves at once. A
 * deleted chat leaves a tombstone, and saving over a tombstone answers "gone".
 *
 * Pure: the database comes in as `ChatRepo` (chat-server.ts). Nothing here logs.
 */

import { CHAT_TTL_MS, isChatId, isStale, MAX_CHATS, mergeChats, parseChat, type Chat } from "./chat-model";

export interface ChatSummaryRow {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

export interface StoredChat extends Chat {
  rev: number;
  deleted: boolean;
}

export interface ChatRepo {
  /** The member's chats that exist, newest activity first, without messages. */
  list(userId: string, limit: number): Promise<ChatSummaryRow[]>;
  /** Ids of the member's deleted chats, newest deletion first. */
  deletedIds(userId: string, limit: number): Promise<string[]>;
  find(userId: string, id: string): Promise<StoredChat | null>;
  /** False when the member already has a chat (or tombstone) with this id. */
  insert(userId: string, chat: Chat, expiresAt: number): Promise<boolean>;
  /** Replaces the chat only while it exists at `rev`, and moves it to `rev + 1`; false otherwise. */
  replace(userId: string, chat: Chat, rev: number, expiresAt: number): Promise<boolean>;
  /** Turns the chats (all of the member's when `ids` is null) into tombstones, creating one for a single unknown id. */
  bury(userId: string, ids: string[] | null, now: number, expiresAt: number): Promise<void>;
  /** Drops tombstones beyond the newest `keep`. */
  pruneDeleted(userId: string, keep: number): Promise<void>;
}

/** Tombstones kept per account; with 50 chats at a time this is many months of deleting. */
export const MAX_TOMBSTONES = 500;
/** Two saves of one chat at the same moment: the loser reads again and merges. */
const SAVE_ATTEMPTS = 4;

export type SaveResult = { ok: true; rev: number; chat: Chat } | { ok: false; reason: "invalid" | "gone" | "busy" };

const plain = ({ id, title, titleAt, createdAt, updatedAt, messages }: Chat): Chat => ({ id, title, titleAt, createdAt, updatedAt, messages });

export async function listChats(repo: ChatRepo, userId: string, now: number): Promise<{ chats: ChatSummaryRow[]; deleted: string[] }> {
  const [chats, deleted] = await Promise.all([repo.list(userId, MAX_CHATS), repo.deletedIds(userId, MAX_TOMBSTONES)]);
  return { chats: chats.filter((c) => !isStale(c, now)), deleted };
}

export async function readChat(repo: ChatRepo, userId: string, id: unknown): Promise<{ rev: number; chat: Chat } | null> {
  if (!isChatId(id)) return null;
  const stored = await repo.find(userId, id);
  return stored && !stored.deleted ? { rev: stored.rev, chat: plain(stored) } : null;
}

export async function saveChat(repo: ChatRepo, userId: string, id: unknown, body: unknown, now: number): Promise<SaveResult> {
  const mine = parseChat(body, now);
  if (!isChatId(id) || !mine || mine.id !== id || isStale(mine, now)) return { ok: false, reason: "invalid" };
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const stored = await repo.find(userId, id);
    if (stored?.deleted) return { ok: false, reason: "gone" };
    const chat = stored ? mergeChats(plain(stored), mine) : mine;
    const expiresAt = chat.updatedAt + CHAT_TTL_MS;
    if (!stored) {
      if (!(await repo.insert(userId, chat, expiresAt))) continue;
      await makeRoom(repo, userId, id, now);
      return { ok: true, rev: 1, chat };
    }
    // Nothing new in this copy: no write, and other devices are not told to fetch it again.
    if (JSON.stringify(chat) === JSON.stringify(plain(stored))) return { ok: true, rev: stored.rev, chat };
    if (await repo.replace(userId, chat, stored.rev, expiresAt)) return { ok: true, rev: stored.rev + 1, chat };
  }
  return { ok: false, reason: "busy" };
}

/** Past the limit the chats untouched longest are deleted, like in the browser. The one just saved stays. */
async function makeRoom(repo: ChatRepo, userId: string, savedId: string, now: number): Promise<void> {
  // One more than could be left over by saves arriving together.
  const extra = (await repo.list(userId, MAX_CHATS * 2)).slice(MAX_CHATS).map((c) => c.id).filter((id) => id !== savedId);
  if (extra.length) await repo.bury(userId, extra, now, now + CHAT_TTL_MS);
}

/** Deletes one chat; also remembers an id that was never saved, because another device may still send it. False for an id that cannot be one. */
export async function deleteChat(repo: ChatRepo, userId: string, id: unknown, now: number): Promise<boolean> {
  if (!isChatId(id)) return false;
  await repo.bury(userId, [id], now, now + CHAT_TTL_MS);
  await repo.pruneDeleted(userId, MAX_TOMBSTONES);
  return true;
}

export async function deleteAllChats(repo: ChatRepo, userId: string, now: number): Promise<void> {
  await repo.bury(userId, null, now, now + CHAT_TTL_MS);
  await repo.pruneDeleted(userId, MAX_TOMBSTONES);
}
