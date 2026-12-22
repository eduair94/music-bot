/**
 * The assistant's chats, for the life of the page: which chat is open, the
 * answers arriving, what the browser keeps and what the account keeps.
 *
 * One store per page (useAssistantChat.ts), shared by the floating panel and
 * /assistant, so moving between them never loses the chat or cuts an answer.
 * The browser's copy (chatStorage.ts) is written first and always; when the
 * visitor is signed in, the same chats are saved to the account
 * (/api/assistant/chats) and other devices' chats come back.
 *
 * Nothing here starts a turn or presses a card by itself: a chat request goes
 * out only from `send` and `retry`, a confirmation only from `confirm`. A chat
 * that is restored, opened or synced is only ever read.
 *
 * Message text is never logged or sent to analytics from here. Everything the
 * browser provides comes in through `ChatEnv`, so the store runs in tests.
 */

import {
  answerId,
  cleanTitle,
  isStale,
  MAX_CHATS,
  parseChat,
  sortChats,
  titleFrom,
  type Chat,
  type ConfirmCard,
  type UiMessage,
} from "../../lib/assistant/chat-model";
import type { ImageRef } from "../../lib/assistant/images";
import { createSseParser, type AssistantEvent, type ErrorCode } from "../../lib/assistant/sse";
import { MAX_USER_CHARS } from "../../lib/assistant/validate";
import { addNote, alreadyRanNote, applyEvent, confirmOutcome, contextPath, dropBlankTail, findCard, httpFailure, patchCard, prepareRetry, retryAnswer, settleRunning } from "./chatState";
import {
  accountScope,
  chatKey,
  ChatStorage,
  CURRENT_KEY,
  decodeChat,
  isBehind,
  isDirty,
  LOCAL_SCOPE,
  mergeLocal,
  parseKey,
  SCOPE_KEY,
  type LocalChat,
  type StorageLike,
} from "./chatStorage";
import { buildOutgoing, confirmNote, cutEnd, LEGACY_KEY, loadLegacyHistory } from "./history";
import type { ImageBox } from "./imageBox";
import { safeHref } from "./markdown";
import { attachImages } from "./outgoingImages";
import type { NewImage } from "./prepareImage";

export interface ChatFailure {
  code: ErrorCode | "network" | "other_tab";
  retryAfterSec?: number;
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
  /** An answer is arriving in this chat. */
  answering: boolean;
}

export interface ChatSnapshot {
  /** Saved chats, newest activity first. A new chat appears with its first question. */
  chats: ChatSummary[];
  currentId: string;
  messages: UiMessage[];
  streaming: boolean;
  error: ChatFailure | null;
  /** Where chats are kept; `nowhere` when the browser blocks storage and nobody is signed in. */
  kept: "browser" | "account" | "nowhere";
  /** The open chat's messages are being fetched from the account, or could not be. */
  loading: boolean;
  loadFailed: boolean;
  /** The account could not be reached: changes wait in this browser. */
  syncFailed: boolean;
  /** An image of the open chat could not be saved: it lasts until the page closes. */
  imageNotKept: boolean;
}

export interface ChatEnv {
  local: StorageLike | null;
  session: StorageLike | null;
  images: ImageBox;
  origin: string;
  fetch: typeof fetch;
  now(): number;
  newId(): string;
  /** Runs `work` holding a lock shared by this browser's tabs; false, without running it, when another tab holds it. */
  withLock(name: string, work: () => Promise<void>): Promise<boolean>;
}

/** What the open panel tells the store about the page, and gets told back. */
export interface PanelHandlers {
  path: string;
  locale: string;
  onNavigate: (path: string) => void;
  /**
   * Every stream event of a live turn, for analytics; a `navigate` arrives
   * only when it was followed, with the checked path. Throwing here never
   * breaks the chat.
   */
  onEvent?: (event: AssistantEvent) => void;
}

/** The server ends a turn after 45 s and pings every 15 s: this much silence, or a turn this long, is a dead connection. */
export const IDLE_TIMEOUT_MS = 40_000;
export const TURN_TIMEOUT_MS = 90_000;
/** Images can take a phone most of this to upload; the silence rule starts once they have arrived. */
const UPLOAD_TIMEOUT_MS = 75_000;
export const CONFIRM_TIMEOUT_MS = 30_000;
const ACCOUNT_TIMEOUT_MS = 12_000;
/** Text still arriving is saved this often; tool results and cards at once. */
const SAVE_EVERY_MS = 1_000;
/** Reopening the panel does not ask the account for its list again within this time. */
const SYNC_EVERY_MS = 10_000;
/** A chat saved this recently may be missing from a list the account answered earlier. */
const LIST_LAG_MS = 2 * 60_000;
const RETRY_FIRST_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

const CHATS_URL = "/api/assistant/chats";
const JSON_HEADERS = { "Content-Type": "application/json" };
const ACCOUNT_SCOPE = /^a-[0-9a-f]{8,64}$/;

export const EMPTY_SNAPSHOT: ChatSnapshot = { chats: [], currentId: "", messages: [], streaming: false, error: null, kept: "browser", loading: false, loadFailed: false, syncFailed: false, imageNotKept: false };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const imagesOf = (messages: UiMessage[] = []): ImageRef[] => messages.flatMap((m) => m.images ?? []);

interface RemoteSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

export class ChatStore {
  private readonly storage: ChatStorage;
  private readonly session: ChatStorage;
  private readonly keepsLocally: boolean;
  private readonly listeners = new Set<() => void>();
  private chats = new Map<string, LocalChat>();
  /** Chats known to be in localStorage: one that is gone from there was deleted by another tab. */
  private stored = new Set<string>();
  private scope = LOCAL_SCOPE;
  private currentId: string;
  private readonly live = new Map<string, AbortController>();
  private readonly failures = new Map<string, ChatFailure>();
  private readonly savedAt = new Map<string, number>();
  private readonly loading = new Set<string>();
  private readonly loadFailed = new Set<string>();
  /** Pictures sent from this page that the browser has not saved (yet, or at all). */
  private readonly pictures = new Map<string, Blob>();
  private readonly notKept = new Set<string>();
  private sweeping = false;
  private syncFailed = false;
  private lastSync = 0;
  private retryDelay = RETRY_FIRST_MS;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Account requests run one at a time, so a list never crosses a save. */
  private queue: Promise<void> = Promise.resolve();
  private handlers: PanelHandlers | null = null;
  private snapshot: ChatSnapshot = EMPTY_SNAPSHOT;

  constructor(private readonly env: ChatEnv) {
    this.storage = new ChatStorage(env.local);
    this.session = new ChatStorage(env.session);
    this.keepsLocally = this.storage.works();
    this.scope = this.savedScope();
    this.load();
    this.currentId = this.session.get(CURRENT_KEY) || this.storage.get(CURRENT_KEY) || env.newId();
    this.adoptLegacy();
    if (!this.chats.has(this.currentId)) this.currentId = env.newId();
    this.rebuild();
    this.sweepImages();
  }

  // --- React's side ---------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ChatSnapshot => this.snapshot;

  /** The panel on screen; null once it is gone. An answer keeps arriving either way, but opens no page without one. */
  setHandlers(handlers: PanelHandlers | null): void {
    this.handlers = handlers;
  }

  private rebuild(): void {
    const current = this.chats.get(this.currentId);
    this.snapshot = {
      chats: sortChats(this.chats.values()).map(({ id, title, updatedAt }) => ({ id, title, updatedAt, answering: this.live.has(id) })),
      currentId: this.currentId,
      messages: current?.messages ?? EMPTY_SNAPSHOT.messages,
      streaming: this.live.has(this.currentId),
      error: this.failures.get(this.currentId) ?? null,
      kept: this.signedIn ? "account" : this.keepsLocally ? "browser" : "nowhere",
      loading: current !== undefined && isBehind(current) && !this.loadFailed.has(this.currentId),
      loadFailed: this.loadFailed.has(this.currentId),
      syncFailed: this.syncFailed,
      imageNotKept: imagesOf(current?.messages).some((image) => this.notKept.has(image.id)),
    };
  }

  private emit(): void {
    this.rebuild();
    for (const listener of [...this.listeners]) listener();
  }

  // --- the browser's copy -------------------------------------------------------

  private get signedIn(): boolean {
    return this.scope !== LOCAL_SCOPE;
  }

  private savedScope(): string {
    const scope = this.storage.get(SCOPE_KEY) ?? "";
    return ACCOUNT_SCOPE.test(scope) ? scope : LOCAL_SCOPE;
  }

  /** Reads the scope's chats; an answer still arriving here keeps its live copy. */
  private load(): void {
    const before = this.chats;
    this.chats = new Map(this.storage.readAll(this.scope, this.env.now()).map((c) => [c.id, c]));
    this.stored = new Set(this.chats.keys());
    for (const id of this.live.keys()) {
      const mine = before.get(id);
      const saved = this.chats.get(id);
      if (mine) this.chats.set(id, saved ? mergeLocal(mine, saved) : mine);
    }
  }

  /** The one conversation an older version kept for this tab becomes a chat. */
  private adoptLegacy(): void {
    const messages = loadLegacyHistory(this.env.session, this.env.now());
    this.session.remove(LEGACY_KEY);
    if (messages.length === 0) return;
    this.currentId = this.env.newId();
    this.chats.set(this.currentId, this.blank(this.currentId, messages));
    this.save(this.currentId);
    this.rememberCurrent();
  }

  private blank(id: string, messages: UiMessage[]): LocalChat {
    const now = this.env.now();
    return { id, title: titleFrom(messages), titleAt: 0, createdAt: now, updatedAt: now, messages, rev: 0, remoteRev: 0, changedAt: now, pushedAt: 0 };
  }

  private rememberCurrent(): void {
    this.session.set(CURRENT_KEY, this.currentId);
    this.storage.set(CURRENT_KEY, this.currentId);
  }

  private patch(id: string, change: Partial<LocalChat>): void {
    const chat = this.chats.get(id);
    if (chat) this.chats.set(id, { ...chat, ...change });
  }

  /** Changes a chat's messages in memory; the same array back means nothing changed. */
  private edit(id: string, change: (messages: UiMessage[]) => UiMessage[]): void {
    const chat = this.chats.get(id);
    if (!chat) return;
    const messages = change(chat.messages);
    if (messages !== chat.messages) this.chats.set(id, { ...chat, messages });
  }

  /** Stamps a message (and its chat) as changed now, so this version wins when copies are merged. */
  private touch(id: string, messageId?: string): void {
    const chat = this.chats.get(id);
    if (!chat) return;
    const now = this.env.now();
    this.chats.set(id, {
      ...chat,
      updatedAt: Math.max(now, chat.updatedAt),
      changedAt: Math.max(now, chat.changedAt + 1),
      messages: messageId ? chat.messages.map((m) => (m.id === messageId ? { ...m, at: Math.max(now, (m.at ?? 0) + 1) } : m)) : chat.messages,
    });
  }

  /** Writes a chat, first taking in what another tab saved of it. */
  private save(id: string): void {
    const mine = this.chats.get(id);
    if (!mine) return;
    const now = this.env.now();
    this.savedAt.set(id, now);
    const raw = this.storage.get(chatKey(this.scope, id));
    if (raw === null && this.stored.has(id)) {
      // Deleted in another tab: writing it back would undo that.
      this.drop(id);
      return;
    }
    const theirs = decodeChat(raw, now);
    const chat = theirs ? mergeLocal(mine, theirs) : mine;
    this.chats.set(id, chat);
    let written = this.storage.write(this.scope, chat, now);
    // Full: the oldest chats make room for the one in use. Without room it lives until the page closes.
    for (const old of written || !this.keepsLocally ? [] : sortChats(this.chats.values()).reverse()) {
      if (!this.expendable(old)) continue;
      this.evict(old.id);
      written = this.storage.write(this.scope, chat, now);
      if (written) break;
    }
    if (written) this.stored.add(id);
    for (const old of sortChats(this.chats.values()).slice(MAX_CHATS)) if (this.expendable(old)) this.evict(old.id);
  }

  /** Not the open chat, not one being answered, and nothing the account is still waiting for. */
  private expendable(chat: LocalChat): boolean {
    return chat.id !== this.currentId && !this.live.has(chat.id) && !(this.signedIn && isDirty(chat));
  }

  private evict(id: string): void {
    this.storage.delete(this.scope, id);
    this.stored.delete(id);
    this.chats.delete(id);
    this.sweepImages();
  }

  /** Takes a chat off this page (deleted here, in another tab or on another device). */
  private drop(id: string): void {
    this.live.get(id)?.abort();
    this.live.delete(id);
    this.failures.delete(id);
    this.loading.delete(id);
    this.loadFailed.delete(id);
    this.evict(id);
    if (id === this.currentId) {
      this.currentId = this.env.newId();
      this.rememberCurrent();
    }
  }

  /** The page is going away: keep what has arrived of any answer. */
  flush(): void {
    for (const id of [...this.live.keys()]) this.save(id);
  }

  /** Another tab changed localStorage (`key` null: it was cleared). */
  onStorage(key: string | null, value: string | null): void {
    if (key === null || key === SCOPE_KEY) {
      const scope = this.savedScope();
      if (key !== null && scope === this.scope) return;
      if (this.signedIn && scope !== this.scope) this.abortAll();
      this.scope = scope;
      this.load();
      if (!this.chats.has(this.currentId)) this.currentId = this.env.newId();
      this.emit();
      return;
    }
    const about = parseKey(key);
    if (!about || about.scope !== this.scope) return;
    if (value === null) {
      if (!this.chats.has(about.id)) return;
      this.drop(about.id);
    } else {
      const theirs = decodeChat(value, this.env.now());
      if (!theirs) return;
      const mine = this.chats.get(about.id);
      this.chats.set(about.id, mine ? mergeLocal(mine, theirs) : theirs);
      this.stored.add(about.id);
    }
    this.emit();
  }

  private abortAll(): void {
    for (const controller of this.live.values()) controller.abort();
    this.live.clear();
    this.failures.clear();
  }

  // --- chats --------------------------------------------------------------------

  /** Starts a new chat. The one that was open stays in the list. */
  newChat(): void {
    if (!this.chats.has(this.currentId)) return;
    this.currentId = this.env.newId();
    this.rememberCurrent();
    this.emit();
  }

  open(id: string): void {
    const chat = this.chats.get(id);
    if (!chat) return;
    this.currentId = id;
    this.rememberCurrent();
    if (isBehind(chat)) this.fetchMessages(id);
    this.emit();
  }

  rename(id: string, name: string): void {
    const chat = this.chats.get(id);
    const title = cleanTitle(name);
    if (!chat || !title || title === chat.title) return;
    const now = this.env.now();
    this.patch(id, { title, titleAt: Math.max(now, chat.titleAt + 1), changedAt: Math.max(now, chat.changedAt + 1) });
    this.save(id);
    this.emit();
    this.push(id);
  }

  /** Deletes a chat here at once, and in the account as soon as it answers. */
  remove(id: string): void {
    if (!this.chats.has(id)) return;
    this.drop(id);
    if (this.signedIn) {
      this.storage.setPendingDeletes(this.scope, [...this.storage.pendingDeletes(this.scope), id]);
      this.enqueue(() => this.sendDeletes([id]));
    }
    this.emit();
  }

  /** Deletes every chat. False when the account did not answer; then nothing was deleted anywhere. */
  async removeAll(): Promise<boolean> {
    const { scope } = this;
    if (this.signedIn) {
      let ok = false;
      await this.enqueue(async () => {
        ok = (await this.request("DELETE", CHATS_URL)).status === 200;
      });
      if (!ok || scope !== this.scope) return false;
      this.storage.setPendingDeletes(scope, []);
    }
    for (const id of [...this.chats.keys()]) this.drop(id);
    this.emit();
    return true;
  }

  // --- images -----------------------------------------------------------------------

  /** A picture of a chat; null when it is not in this browser. */
  async image(id: string): Promise<Blob | null> {
    return this.pictures.get(id) ?? (await this.env.images.get(id));
  }

  /** Saves pictures whose chat is already saved. One that finds no room stays usable until the page closes. */
  private keepImages(images: NewImage[]): void {
    for (const { id, blob } of images) {
      this.pictures.set(id, blob);
      void this.env.images.put(id, blob).then((kept) => {
        if (kept) {
          this.pictures.delete(id);
          return;
        }
        this.notKept.add(id);
        this.emit();
      });
    }
  }

  /** Deletes the pictures no chat refers to any more. Without a readable list of chats, nothing can be called unused. */
  private sweepImages(): void {
    if (this.sweeping || !this.keepsLocally) return;
    this.sweeping = true;
    // Once the change that asked for it is over: the chats are then all in their place.
    void Promise.resolve().then(async () => {
      this.sweeping = false;
      const wanted = () => new Set([...this.storage.imageIds(this.env.now()), ...[...this.chats.values()].flatMap((c) => imagesOf(c.messages)).map((image) => image.id)]);
      for (const id of [...this.pictures.keys()]) if (!wanted().has(id)) this.pictures.delete(id);
      await this.env.images.keepOnly(wanted);
    });
  }

  // --- turns ----------------------------------------------------------------------

  send(text: string, images: NewImage[] = []): void {
    const id = this.currentId;
    const chat = this.chats.get(id);
    // Without the chat's earlier messages the answer would ignore them.
    if (this.live.has(id) || (chat && isBehind(chat))) return;
    const clean = cutEnd(text.trim(), MAX_USER_CHARS);
    if (!clean) return;
    const last = chat?.messages[chat.messages.length - 1];
    const at = Math.max(this.env.now(), (last?.at ?? 0) + 1);
    const question: UiMessage = { id: this.env.newId(), role: "user", text: clean, at, ...(images.length ? { images: images.map(({ id: image, w, h }) => ({ id: image, w, h })) } : {}) };
    const answer: UiMessage = { id: answerId(question.id), role: "assistant", text: "", at, cut: true };
    if (chat) this.edit(id, (m) => [...m, question, answer]);
    else this.chats.set(id, this.blank(id, [question, answer]));
    this.rememberCurrent();
    void this.run(id, "", images);
  }

  /** Asks the last question again. What the cut attempt already ran stays visible, and the model is told not to run it again. */
  retry(): void {
    const id = this.currentId;
    const messages = this.chats.get(id)?.messages ?? [];
    const base = prepareRetry(messages);
    if (!base || this.live.has(id)) return;
    const previous = messages[base.length];
    const answer = { ...retryAnswer(previous, answerId(base[base.length - 1].id), Math.max(this.env.now(), (previous?.at ?? 0) + 1)), cut: true as const };
    this.edit(id, () => [...base, answer]);
    void this.run(id, alreadyRanNote(answer));
  }

  stop(): void {
    this.live.get(this.currentId)?.abort();
  }

  private async run(id: string, note: string, images: NewImage[] = []): Promise<void> {
    const controller = new AbortController();
    this.live.set(id, controller);
    this.failures.delete(id);
    // Saved before anything is asked: a reload from here on keeps the question.
    this.touch(id);
    this.save(id);
    // After the chat, so no other tab takes them for unused.
    this.keepImages(images);
    this.emit();
    // One answer at a time per chat, in the whole browser.
    const ran = await this.env.withLock(`bypass-chat:${id}`, () => this.turn(id, controller, note));
    if (!ran && this.live.get(id) === controller) this.finish(id, { code: "other_tab" }, false);
  }

  /** Streams one answer into the chat's last message, which is the question's (still empty) answer. */
  private async turn(id: string, controller: AbortController, note: string): Promise<void> {
    let failure: ChatFailure | null = null;
    let finished = false;
    let timedOut = false;
    const current = () => this.live.get(id) === controller;
    const giveUp = () => {
      timedOut = true;
      controller.abort();
    };
    const total = setTimeout(giveUp, TURN_TIMEOUT_MS);
    let idle: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(idle);
      idle = setTimeout(giveUp, IDLE_TIMEOUT_MS);
    };

    const onEvent = (event: AssistantEvent) => {
      if (!current() || controller.signal.aborted) return;
      if (event.type !== "navigate") this.report(event);
      switch (event.type) {
        case "navigate":
          this.navigate(id, event.path);
          return;
        case "error":
          failure = { code: event.code, ...(event.retryAfterSec !== undefined ? { retryAfterSec: event.retryAfterSec } : {}) };
          return;
        case "done":
          finished = true;
          return;
        default: {
          const before = this.chats.get(id)?.messages;
          this.edit(id, (messages) => applyEvent(messages, event));
          if (this.chats.get(id)?.messages === before) return;
          // An action's result is saved at once: a reload must not hide that it ran.
          if (event.type !== "text" || this.env.now() - (this.savedAt.get(id) ?? 0) >= SAVE_EVERY_MS) {
            this.touch(id, this.lastId(id));
            this.save(id);
          }
          this.emit();
        }
      }
    };

    try {
      const messages = await attachImages(buildOutgoing(this.chats.get(id)?.messages ?? [], note), (image) => this.image(image));
      idle = setTimeout(giveUp, messages.some((m) => m.images) ? UPLOAD_TIMEOUT_MS : IDLE_TIMEOUT_MS);
      const res = await this.env.fetch("/api/assistant/chat", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ messages, context: { path: contextPath(this.handlers?.path ?? "/"), ...(this.handlers ? { locale: this.handlers.locale } : {}) } }),
        signal: controller.signal,
      });
      alive();
      if (!res.ok) {
        failure = httpFailure(res.status, await res.json().catch(() => null), res.headers.get("Retry-After"));
      } else if (!res.body) {
        failure = { code: "network" };
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const feed = createSseParser(onEvent);
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          alive();
          feed(decoder.decode(value, { stream: true }));
        }
        feed(decoder.decode());
        // A stream that closes without `done` or `error` was cut off.
        if (!finished && !failure) failure = { code: "network" };
      }
    } catch {
      if (!controller.signal.aborted) failure = { code: "network" };
    } finally {
      clearTimeout(total);
      clearTimeout(idle);
      if (current()) this.finish(id, timedOut ? { code: "timeout" } : controller.signal.aborted ? null : failure, controller.signal.aborted && !timedOut);
    }
  }

  private lastId(id: string): string | undefined {
    const messages = this.chats.get(id)?.messages;
    return messages?.[messages.length - 1]?.id;
  }

  /** Ends a turn: complete, failed (the answer stays marked as cut), or stopped by the visitor. */
  private finish(id: string, failure: ChatFailure | null, stopped: boolean): void {
    this.live.delete(id);
    if (failure) this.failures.set(id, failure);
    const last = this.lastId(id);
    this.edit(id, (messages) => {
      const settled = settleRunning(messages);
      return dropBlankTail(failure && !stopped ? settled : settled.map((m) => (m.id === last && m.cut ? { ...m, cut: undefined } : m)));
    });
    this.touch(id, last);
    this.save(id);
    this.emit();
    this.push(id);
  }

  private report(event: AssistantEvent): void {
    try {
      this.handlers?.onEvent?.(event);
    } catch {
      // Analytics must never break the chat.
    }
  }

  /** Follows a page the answer names, only while its chat is the one on screen. */
  private navigate(id: string, path: string): void {
    // The server only names site pages; this re-checks, because it is cheap.
    const target = safeHref(path, this.env.origin);
    if (!target || id !== this.currentId || !this.handlers) return;
    this.report({ type: "navigate", path: target });
    try {
      this.handlers.onNavigate(target);
    } catch {
      // A failing navigation must not look like a broken chat.
    }
  }

  // --- Confirm cards -----------------------------------------------------------------

  /** Records a card's new state; once it is final, the model is told on the next turn. */
  private settleCard(chatId: string, messageId: string, cardId: string, patch: Partial<Omit<ConfirmCard, "id">>): void {
    this.edit(chatId, (messages) => {
      const patched = patchCard(messages, messageId, cardId, patch);
      const card = findCard(patched, messageId, cardId);
      return card ? addNote(patched, messageId, confirmNote(card)) : patched;
    });
    this.touch(chatId, messageId);
    this.save(chatId);
    this.emit();
  }

  /** Sends the card the visitor pressed. Only a card received on this page can be: a restored one has no token. */
  async confirm(messageId: string, cardId: string, copy: { done: string; failed: string; network: string }): Promise<void> {
    const chatId = this.currentId;
    const card = findCard(this.chats.get(chatId)?.messages ?? [], messageId, cardId);
    if (!card || card.state !== "pending") return;
    if (!card.token || this.env.now() >= card.expiresAt) {
      this.settleCard(chatId, messageId, cardId, { state: "expired" });
      return;
    }
    // Saved as running first: if the page goes away now, the card comes back as "result unknown", never as untouched.
    this.settleCard(chatId, messageId, cardId, { state: "running" });
    let result: { state: ConfirmCard["state"]; outcome?: string };
    const timeout = AbortSignal.timeout(CONFIRM_TIMEOUT_MS);
    try {
      const res = await this.env.fetch("/api/assistant/confirm", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ token: card.token }), signal: timeout });
      result = confirmOutcome(res.status, await res.json().catch(() => null), copy);
    } catch {
      result = timeout.aborted ? { state: "unknown" } : { state: "failed", outcome: copy.network };
    }
    this.settleCard(chatId, messageId, cardId, { ...result, token: undefined });
    this.push(chatId);
  }

  cancel(messageId: string, cardId: string): void {
    const chatId = this.currentId;
    if (findCard(this.chats.get(chatId)?.messages ?? [], messageId, cardId)?.state !== "pending") return;
    this.settleCard(chatId, messageId, cardId, { state: "cancelled", token: undefined });
    this.push(chatId);
  }

  // --- the account -----------------------------------------------------------------------

  /**
   * Who the status check says is signed in: the account's code, or null.
   * Signing in moves the chats made signed out into the account; signing out
   * (or another account) takes the previous account's chats off this browser.
   */
  setAccount(account: string | null): void {
    const next = account ? accountScope(account) : LOCAL_SCOPE;
    if (next !== LOCAL_SCOPE && !ACCOUNT_SCOPE.test(next)) return;
    if (next === this.scope) {
      if (!this.signedIn) return;
      this.sync();
      return;
    }
    const now = this.env.now();
    if (this.signedIn) this.abortAll();
    if (next === LOCAL_SCOPE) {
      this.storage.forgetAccounts();
      this.scope = next;
      this.load();
      this.sweepImages();
      this.syncFailed = false;
      this.stopRetrying();
    } else {
      const mine = this.signedIn ? this.storage.readAll(LOCAL_SCOPE, now) : [...this.chats.values()];
      this.storage.forgetAccounts(next);
      // Before any chat moves, so other tabs follow instead of seeing deletions.
      this.storage.set(SCOPE_KEY, next);
      this.scope = next;
      this.load();
      for (const chat of mine) {
        const theirs = this.chats.get(chat.id);
        this.chats.set(chat.id, theirs ? mergeLocal(chat, theirs) : chat);
        this.save(chat.id);
        if (this.stored.has(chat.id)) this.storage.delete(LOCAL_SCOPE, chat.id);
      }
      this.sweepImages();
      this.lastSync = 0;
    }
    if (!this.chats.has(this.currentId)) this.currentId = this.env.newId();
    this.emit();
    if (this.signedIn) this.sync();
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const { scope } = this;
    this.queue = this.queue.then(async () => {
      if (scope !== this.scope || !this.signedIn) return;
      try {
        await work();
      } catch {
        this.accountDown();
      }
    });
    return this.queue;
  }

  /** One account request. Throws unless it succeeded, said "no such chat" (404, 410) or refused the chat itself (400). */
  private async request(method: string, url: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const { scope } = this;
    const res = await this.env.fetch(url, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
      ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }),
    });
    const answer: unknown = await res.json().catch(() => null);
    if (scope !== this.scope) throw new Error("account changed");
    if (res.status === 401) {
      this.setAccount(null);
      throw new Error("signed out");
    }
    if (!res.ok && ![400, 404, 410].includes(res.status)) throw new Error(`HTTP ${res.status}`);
    return { status: res.status, body: answer };
  }

  private accountDown(): void {
    if (!this.signedIn) return;
    this.syncFailed = true;
    const open = this.chats.get(this.currentId);
    if (open && isBehind(open)) this.loadFailed.add(open.id);
    this.emit();
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.sync(true);
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
  }

  private stopRetrying(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryDelay = RETRY_FIRST_MS;
  }

  /** Brings the account and this browser together: deletions, then the list, then what only this browser has. */
  sync(force = false): void {
    if (!this.signedIn || (!force && this.env.now() - this.lastSync < SYNC_EVERY_MS)) return;
    this.lastSync = this.env.now();
    void this.enqueue(async () => {
      await this.sendDeletes(this.storage.pendingDeletes(this.scope));
      const askedAt = this.env.now();
      this.reconcile((await this.request("GET", CHATS_URL)).body, askedAt);
      for (const chat of sortChats(this.chats.values())) if (isDirty(chat) && !this.live.has(chat.id)) await this.sendChat(chat.id);
      this.stopRetrying();
      this.syncFailed = false;
      this.emit();
      const open = this.chats.get(this.currentId);
      if (open && isBehind(open)) this.fetchMessages(open.id);
    });
  }

  private async sendDeletes(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.request("DELETE", `${CHATS_URL}/${id}`);
      this.storage.setPendingDeletes(
        this.scope,
        this.storage.pendingDeletes(this.scope).filter((x) => x !== id),
      );
    }
  }

  /** Applies the account's list: new chats appear (their messages come when opened), deleted ones go. */
  private reconcile(body: unknown, askedAt: number): void {
    if (!isRecord(body) || !Array.isArray(body.chats) || !Array.isArray(body.deleted)) throw new Error("bad list");
    const now = this.env.now();
    const waiting = new Set(this.storage.pendingDeletes(this.scope));
    const remote = new Map<string, RemoteSummary>();
    for (const raw of body.chats as unknown[]) {
      const chat = isRecord(raw) ? decodeChat(JSON.stringify({ ...raw, rev: 0, remoteRev: raw.rev, messages: [] }), now) : null;
      if (chat && !waiting.has(chat.id)) remote.set(chat.id, { ...chat, rev: chat.remoteRev });
    }
    for (const id of body.deleted as unknown[]) if (typeof id === "string" && this.chats.has(id)) this.drop(id);
    for (const chat of [...this.chats.values()]) {
      // Saved in the account before and no longer listed: it made room for newer ones there.
      if (chat.rev > 0 && !remote.has(chat.id) && !isDirty(chat) && !this.live.has(chat.id) && chat.changedAt < askedAt - LIST_LAG_MS) this.drop(chat.id);
    }
    for (const theirs of remote.values()) {
      const mine = this.chats.get(theirs.id);
      if (mine && mine.remoteRev >= theirs.rev) continue;
      if (!mine && isStale(theirs, now)) continue;
      this.chats.set(theirs.id, {
        ...(mine ?? { ...theirs, titleAt: 0, messages: [], changedAt: 0, pushedAt: 0 }),
        // Shown at once; the rest arrives with the messages.
        ...(mine && isDirty(mine) ? {} : { title: theirs.title, updatedAt: Math.max(theirs.updatedAt, mine?.updatedAt ?? 0) }),
        rev: mine?.rev ?? 0,
        remoteRev: theirs.rev,
      });
      this.save(theirs.id);
    }
    this.emit();
  }

  /** Saves a chat to the account soon; a turn still arriving is saved when it ends. */
  private push(id: string): void {
    if (this.signedIn) void this.enqueue(() => this.sendChat(id));
  }

  private async sendChat(id: string): Promise<void> {
    const chat = this.chats.get(id);
    if (!chat || !isDirty(chat) || this.live.has(id)) return;
    const saved = chat.messages.length ? parseChat(chat, this.env.now()) : null;
    if (!saved) return;
    const answer = await this.request("PUT", `${CHATS_URL}/${id}`, saved);
    if (answer.status === 400) {
      // The account will never take this copy (say, a clock months behind): it stays in the browser until it changes.
      this.patch(id, { pushedAt: chat.changedAt });
      this.save(id);
      return;
    }
    this.takeIn(id, answer, chat.changedAt);
  }

  /** Merges the account's answer about one chat; "gone" removes it here too. */
  private takeIn(id: string, answer: { status: number; body: unknown }, pushedAt = 0): void {
    const mine = this.chats.get(id);
    if (!mine) return;
    if (answer.status === 404 || answer.status === 410) {
      this.drop(id);
      this.emit();
      return;
    }
    const body = isRecord(answer.body) ? answer.body : {};
    const theirs: Chat | null = parseChat(body.chat, this.env.now());
    const rev = typeof body.rev === "number" && body.rev > 0 ? body.rev : 0;
    if (!theirs || theirs.id !== id || rev === 0) throw new Error("bad chat");
    this.chats.set(id, mergeLocal(mine, { ...theirs, rev, remoteRev: rev, changedAt: 0, pushedAt }));
    this.save(id);
    this.emit();
  }

  /** Fetches the messages of a chat the account has a newer copy of. */
  fetchMessages(id: string): void {
    if (!this.signedIn || this.loading.has(id)) return;
    this.loading.add(id);
    this.loadFailed.delete(id);
    this.emit();
    void this.enqueue(async () => {
      try {
        this.takeIn(id, await this.request("GET", `${CHATS_URL}/${id}`));
      } catch (error) {
        this.loadFailed.add(id);
        throw error;
      } finally {
        this.loading.delete(id);
        this.emit();
      }
    });
  }
}
