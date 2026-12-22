/**
 * Where the assistant's chats live in the browser: `localStorage`, one key per
 * chat, so two tabs saving two chats never touch each other's data and the
 * `storage` event tells the other tabs exactly which chat changed.
 * localStorage is enough because a chat is text and short labels, bounded by
 * chat-model.ts (50 chats of 40 000 characters at worst).
 *
 * Keys carry a scope: `local` for chats made signed out, `a-<code>` for an
 * account's (the code is the server's keyed hash, never the Discord id).
 *
 * Every access is guarded: storage that is missing, blocked, full or damaged
 * makes a read come back empty and a write come back false, never throws.
 */

import { isChatId, isStale, mergeChats, parseChat, toSaved, type Chat } from "../../lib/assistant/chat-model";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export const LOCAL_SCOPE = "local";
export const accountScope = (account: string): string => `a-${account}`;

const PREFIX = "bypass_chats_v1:";
/** The scope this browser showed last, so the right chats appear before the status check answers. */
export const SCOPE_KEY = "bypass_chats_scope";
/** The chat this tab is on (sessionStorage) and the one the browser was on last (localStorage). */
export const CURRENT_KEY = "bypass_chats_current";
/** Account chats deleted here whose deletion the server has not confirmed yet. */
const DELETED_PREFIX = "bypass_chats_deleted:";

/** A chat as the browser keeps it: the chat plus what it knows about the account's copy. */
export interface LocalChat extends Chat {
  /** Newest account revision whose messages are in this copy; 0 = none. */
  rev: number;
  /** Newest account revision known to exist. Above `rev`, the messages still have to be fetched. */
  remoteRev: number;
  /** Local changes are counted by time: the chat is unsaved in the account while `changedAt > pushedAt`. */
  changedAt: number;
  pushedAt: number;
}

export const isDirty = (c: LocalChat): boolean => c.changedAt > c.pushedAt;
/** The account has messages this copy does not. */
export const isBehind = (c: LocalChat): boolean => c.remoteRev > c.rev;

export const chatKey = (scope: string, id: string): string => `${PREFIX}${scope}:${id}`;

/** The scope and chat a storage key is about, or null for any other key. */
export function parseKey(key: string): { scope: string; id: string } | null {
  if (!key.startsWith(PREFIX)) return null;
  const rest = key.slice(PREFIX.length);
  const colon = rest.indexOf(":");
  const id = rest.slice(colon + 1);
  return colon > 0 && isChatId(id) ? { scope: rest.slice(0, colon), id } : null;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function mergeLocal(a: LocalChat, b: LocalChat): LocalChat {
  return {
    ...mergeChats(a, b),
    rev: Math.max(a.rev, b.rev),
    remoteRev: Math.max(a.remoteRev, b.remoteRev),
    changedAt: Math.max(a.changedAt, b.changedAt),
    pushedAt: Math.max(a.pushedAt, b.pushedAt),
  };
}

export function decodeChat(raw: string | null, now: number): LocalChat | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (typeof v !== "object" || v === null) return null;
    const meta = { rev: count(v.rev), remoteRev: count(v.remoteRev), changedAt: count(v.changedAt), pushedAt: count(v.pushedAt) };
    const chat = parseChat(v, now);
    if (chat) return { ...chat, ...meta };
    // A chat known only from the account's list: its title is here, its messages are not yet.
    if (!isChatId(v.id) || typeof v.title !== "string" || v.title === "" || meta.remoteRev <= meta.rev) return null;
    return { id: v.id, title: v.title.slice(0, 200), titleAt: count(v.titleAt), createdAt: count(v.createdAt), updatedAt: count(v.updatedAt), messages: [], ...meta };
  } catch {
    return null;
  }
}

function encodeChat(chat: LocalChat, now: number): string | null {
  const { rev, remoteRev, changedAt, pushedAt } = chat;
  const saved = chat.messages.length ? toSaved(chat, now) : isBehind(chat) ? { ...chat, messages: [] } : null;
  return saved ? JSON.stringify({ ...saved, rev, remoteRev, changedAt, pushedAt }) : null;
}

export class ChatStorage {
  constructor(private readonly storage: StorageLike | null) {}

  get(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  set(key: string, value: string): boolean {
    try {
      if (!this.storage) return false;
      this.storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  remove(key: string): void {
    try {
      this.storage?.removeItem(key);
    } catch {
      // Blocked: there was nothing to read either.
    }
  }

  private keys(): string[] {
    try {
      const { storage } = this;
      if (!storage) return [];
      return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null);
    } catch {
      return [];
    }
  }

  /** False where the browser blocks storage: chats then last only until the page closes. */
  works(): boolean {
    const probe = "bypass_chats_probe";
    const ok = this.set(probe, "1");
    this.remove(probe);
    return ok;
  }

  read(scope: string, id: string, now: number): LocalChat | null {
    return decodeChat(this.get(chatKey(scope, id)), now);
  }

  /** Every readable chat of a scope. Damaged entries and chats past their age limit are removed. */
  readAll(scope: string, now: number): LocalChat[] {
    const chats: LocalChat[] = [];
    for (const key of this.keys()) {
      if (parseKey(key)?.scope !== scope) continue;
      const chat = decodeChat(this.get(key), now);
      if (chat && !isStale(chat, now)) chats.push(chat);
      else this.remove(key);
    }
    return chats;
  }

  /** Every image a saved chat refers to, in any scope. */
  imageIds(now: number): Set<string> {
    const chats = this.keys().map((key) => (parseKey(key) ? decodeChat(this.get(key), now) : null));
    return new Set(chats.flatMap((chat) => (chat?.messages ?? []).flatMap((m) => (m.images ?? []).map((image) => image.id))));
  }

  write(scope: string, chat: LocalChat, now: number): boolean {
    const value = encodeChat(chat, now);
    return value !== null && this.set(chatKey(scope, chat.id), value);
  }

  delete(scope: string, id: string): void {
    this.remove(chatKey(scope, id));
  }

  pendingDeletes(scope: string): string[] {
    try {
      const list: unknown = JSON.parse(this.get(DELETED_PREFIX + scope) ?? "[]");
      return Array.isArray(list) ? list.filter(isChatId) : [];
    } catch {
      return [];
    }
  }

  setPendingDeletes(scope: string, ids: string[]): void {
    if (ids.length) this.set(DELETED_PREFIX + scope, JSON.stringify(ids.slice(-200)));
    else this.remove(DELETED_PREFIX + scope);
  }

  /** Removes every account's chats from this browser, except `keep`'s; chats made signed out stay. */
  forgetAccounts(keep?: string): void {
    for (const key of this.keys()) {
      const scope = parseKey(key)?.scope ?? (key.startsWith(DELETED_PREFIX) ? key.slice(DELETED_PREFIX.length) : null);
      if (scope !== null && scope !== LOCAL_SCOPE && scope !== keep) this.remove(key);
    }
    if (keep === undefined) this.remove(SCOPE_KEY);
  }
}
