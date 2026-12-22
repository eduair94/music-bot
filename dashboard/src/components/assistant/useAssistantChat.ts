"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { newId } from "./chatState";
import { browserImageBox } from "./imageBox";
import type { NewImage } from "./prepareImage";
import { ChatStore, EMPTY_SNAPSHOT, type ChatEnv, type ChatFailure, type PanelHandlers } from "./chatStore";
import { errorWait } from "./strings";

export interface ChatError extends ChatFailure {
  message: string;
}

/** The storage, or null where the browser blocks even naming it. */
function storageOf(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** Web Locks where the browser has them; without them two tabs may answer the same chat at once, and the saved copies still merge. */
const withLock: ChatEnv["withLock"] = async (name, work) => {
  if (!navigator.locks) {
    await work();
    return true;
  }
  return navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await work();
    return lock !== null;
  });
};

let store: ChatStore | null = null;

/** The page's chat store, made on first use and kept until the page goes. Browser only. */
function chatStore(): ChatStore {
  if (store) return store;
  const created = new ChatStore({
    local: storageOf("localStorage"),
    session: storageOf("sessionStorage"),
    images: browserImageBox,
    origin: window.location.origin,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    newId,
    withLock,
  });
  window.addEventListener("storage", (e) => {
    if (e.storageArea === storageOf("localStorage")) created.onStorage(e.key, e.newValue);
  });
  window.addEventListener("pagehide", () => created.flush());
  // Back on this tab: another device may have gone on with a chat meanwhile.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") created.sync();
  });
  store = created;
  return created;
}

const subscribe = (listener: () => void) => chatStore().subscribe(listener);
const getSnapshot = () => chatStore().getSnapshot();
const getServerSnapshot = () => EMPTY_SNAPSHOT;

/**
 * The assistant's chats for a panel: the open chat, the list, and what can be
 * done with them. The state lives in chatStore.ts, one per page, so every
 * panel shows the same chats and an answer survives moving between them.
 */
export function useAssistantChat(opts: PanelHandlers) {
  const t = useTranslations("assistant");
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // After every render, so the store always talks to the latest closures.
  useEffect(() => chatStore().setHandlers(opts));
  useEffect(() => () => chatStore().setHandlers(null), []);

  /** The line shown for a failed turn; a rate limit says how long to wait. */
  const error = useMemo<ChatError | null>(() => {
    if (!state.error) return null;
    const { code, retryAfterSec } = state.error;
    const message = t(`errors.${code}`);
    const wait = errorWait(code, retryAfterSec);
    return { ...state.error, message: wait ? t("retryIn", { message, wait: t(`wait.${wait.unit}`, { count: wait.count }) }) : message };
  }, [state.error, t]);

  const confirm = useCallback(
    (messageId: string, cardId: string) => chatStore().confirm(messageId, cardId, { done: t("confirmDone"), failed: t("confirmFailed"), network: t("confirmNetwork") }),
    [t],
  );

  return {
    ...state,
    error,
    confirm,
    send: useCallback((text: string, images?: NewImage[]) => chatStore().send(text, images), []),
    loadImage: useCallback((id: string) => chatStore().image(id), []),
    stop: useCallback(() => chatStore().stop(), []),
    retry: useCallback(() => chatStore().retry(), []),
    cancel: useCallback((messageId: string, cardId: string) => chatStore().cancel(messageId, cardId), []),
    newChat: useCallback(() => chatStore().newChat(), []),
    openChat: useCallback((id: string) => chatStore().open(id), []),
    renameChat: useCallback((id: string, title: string) => chatStore().rename(id, title), []),
    removeChat: useCallback((id: string) => chatStore().remove(id), []),
    removeAllChats: useCallback(() => chatStore().removeAll(), []),
    setAccount: useCallback((account: string | null) => chatStore().setAccount(account), []),
    sync: useCallback(() => chatStore().sync(), []),
    reload: useCallback(() => chatStore().open(chatStore().getSnapshot().currentId), []),
  };
}
