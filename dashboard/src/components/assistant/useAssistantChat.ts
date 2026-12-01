"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { createSseParser, type AssistantEvent, type ErrorCode } from "../../lib/assistant/sse";
import { MAX_USER_CHARS } from "../../lib/assistant/validate";
import { addNote, applyEvent, confirmOutcome, contextPath, dropBlankTail, findCard, httpFailure, newId, patchCard, prepareRetry, settleRunning } from "./chatState";
import { buildOutgoing, confirmNote, cutEnd, loadHistory, saveHistory, type ConfirmCard, type UiMessage } from "./history";
import { safeHref } from "./markdown";
import { errorWait } from "./strings";

export interface ChatError {
  code: ErrorCode | "network";
  message: string;
  retryAfterSec?: number;
}

/** sessionStorage, or null where the browser blocks it. */
function sessionStore(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const JSON_HEADERS = { "Content-Type": "application/json" };

/**
 * The assistant conversation: messages, the live stream, Confirm cards.
 *
 * State lives in `messagesRef` (the source of truth, read and written
 * synchronously) and is mirrored into React state for rendering, so a late
 * stream chunk or a Confirm answer never works from a stale list. Message
 * text is never logged or sent to analytics from here.
 */
export function useAssistantChat(opts: {
  path: string;
  /** The page's language; sent with every turn so the model answers in it. */
  locale: string;
  onNavigate: (path: string) => void;
  /**
   * Every stream event of the live turn, for analytics; a `navigate` arrives
   * only when it was followed, with the checked path. Throwing here never
   * breaks the chat.
   */
  onEvent?: (event: AssistantEvent) => void;
}) {
  const t = useTranslations("assistant");
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<ChatError | null>(null);

  const messagesRef = useRef<UiMessage[]>([]);
  const controllerRef = useRef<AbortController | null>(null);
  /** Bumped by every turn and by reset/unmount; a turn that no longer matches stops touching state. */
  const runRef = useRef(0);
  const pathRef = useRef(opts.path);
  const localeRef = useRef(opts.locale);
  const navigateRef = useRef(opts.onNavigate);
  const eventRef = useRef(opts.onEvent);
  useEffect(() => {
    pathRef.current = opts.path;
    localeRef.current = opts.locale;
    navigateRef.current = opts.onNavigate;
    eventRef.current = opts.onEvent;
  });

  /** The line shown for a failed turn; a rate limit says how long to wait. */
  const errorMessage = useCallback(
    (code: ErrorCode | "network", retryAfterSec?: number) => {
      const message = t(`errors.${code}`);
      const wait = errorWait(code, retryAfterSec);
      return wait ? t("retryIn", { message, wait: t(`wait.${wait.unit}`, { count: wait.count }) }) : message;
    },
    [t],
  );

  const report = useCallback((event: AssistantEvent) => {
    try {
      eventRef.current?.(event);
    } catch {
      // Analytics must never break the chat.
    }
  }, []);

  const commit = useCallback((next: UiMessage[]) => {
    if (next === messagesRef.current) return;
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const persist = useCallback(() => saveHistory(sessionStore(), messagesRef.current), []);

  // Restored after mount, so the first client render matches the server's.
  useEffect(() => {
    if (messagesRef.current.length === 0) commit(loadHistory(sessionStore()));
    return () => {
      runRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [commit]);

  /** Streams one assistant turn into the last message, which must be an empty assistant placeholder. */
  const runTurn = useCallback(async () => {
    const outgoing = buildOutgoing(messagesRef.current);
    if (outgoing.length === 0) {
      commit(dropBlankTail(messagesRef.current));
      return;
    }

    const run = ++runRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    setStreaming(true);
    setError(null);

    const outcome: { failure: ChatError | null; finished: boolean } = { failure: null, finished: false };
    const fail = (code: ErrorCode | "network", retryAfterSec?: number) => {
      outcome.failure = { code, message: errorMessage(code, retryAfterSec), ...(retryAfterSec !== undefined ? { retryAfterSec } : {}) };
    };

    const onEvent = (event: AssistantEvent) => {
      if (runRef.current !== run) return;
      if (event.type !== "navigate") report(event);
      switch (event.type) {
        case "navigate": {
          // The server only names site pages; this re-checks, because it is cheap.
          const target = safeHref(event.path, window.location.origin);
          if (target) {
            report({ type: "navigate", path: target });
            try {
              navigateRef.current(target);
            } catch {
              // A failing navigation must not look like a broken chat.
            }
          }
          return;
        }
        case "error":
          fail(event.code, event.retryAfterSec);
          return;
        case "done":
          outcome.finished = true;
          return;
        default:
          commit(applyEvent(messagesRef.current, event));
      }
    };

    try {
      const res = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ messages: outgoing, context: { path: contextPath(pathRef.current), locale: localeRef.current } }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          // Not JSON (a proxy's page): the status alone decides.
        }
        const failure = httpFailure(res.status, body, res.headers.get("Retry-After"));
        fail(failure.code, failure.retryAfterSec);
        return;
      }
      if (!res.body) {
        fail("network");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const feed = createSseParser(onEvent);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        feed(decoder.decode(value, { stream: true }));
      }
      feed(decoder.decode());
      // A stream that closes without `done` or `error` was cut off.
      if (!outcome.finished && !outcome.failure && !controller.signal.aborted) fail("network");
    } catch {
      if (!controller.signal.aborted) fail("network");
    } finally {
      if (runRef.current === run) {
        controllerRef.current = null;
        commit(dropBlankTail(settleRunning(messagesRef.current)));
        setStreaming(false);
        setError(outcome.failure);
        persist();
      }
    }
  }, [commit, errorMessage, persist, report]);

  const send = useCallback(
    (text: string) => {
      if (controllerRef.current) return;
      const clean = cutEnd(text.trim(), MAX_USER_CHARS);
      if (!clean) return;
      commit([...messagesRef.current, { id: newId(), role: "user", text: clean }, { id: newId(), role: "assistant", text: "" }]);
      // Saved now, not only when the turn ends: following the in-chat sign-in link unmounts the
      // widget mid-turn (it is hidden on /login), and the question must still be there afterwards.
      persist();
      void runTurn();
    },
    [commit, persist, runTurn],
  );

  const stop = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  /** Runs the last question again, dropping whatever the failed turn left. */
  const retry = useCallback(() => {
    if (controllerRef.current) return;
    const base = prepareRetry(messagesRef.current);
    if (!base) return;
    commit([...base, { id: newId(), role: "assistant", text: "" }]);
    void runTurn();
  }, [commit, runTurn]);

  const reset = useCallback(() => {
    runRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    commit([]);
    setStreaming(false);
    setError(null);
    persist();
  }, [commit, persist]);

  /** Records the card's final state and tells the model about it on the next turn. */
  const settleCard = useCallback(
    (messageId: string, cardId: string, patch: Partial<Omit<ConfirmCard, "id">>) => {
      const patched = patchCard(messagesRef.current, messageId, cardId, patch);
      const card = findCard(patched, messageId, cardId);
      commit(card ? addNote(patched, messageId, confirmNote(card)) : patched);
      persist();
    },
    [commit, persist],
  );

  const confirm = useCallback(
    async (messageId: string, cardId: string) => {
      const card = findCard(messagesRef.current, messageId, cardId);
      if (!card || card.state !== "pending") return;
      if (Date.now() >= card.expiresAt) {
        settleCard(messageId, cardId, { state: "expired" });
        return;
      }
      commit(patchCard(messagesRef.current, messageId, cardId, { state: "running" }));

      let result: ReturnType<typeof confirmOutcome>;
      try {
        const res = await fetch("/api/assistant/confirm", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ token: card.token }) });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          // Not JSON: the status alone decides.
        }
        result = confirmOutcome(res.status, body, { done: t("confirmDone"), failed: t("confirmFailed") });
      } catch {
        result = { state: "failed", outcome: t("confirmNetwork") };
      }
      settleCard(messageId, cardId, { state: result.state, outcome: result.outcome });
    },
    [commit, settleCard, t],
  );

  const cancel = useCallback(
    (messageId: string, cardId: string) => {
      if (findCard(messagesRef.current, messageId, cardId)?.state !== "pending") return;
      settleCard(messageId, cardId, { state: "cancelled" });
    },
    [settleCard],
  );

  return { messages, streaming, error, send, stop, retry, reset, confirm, cancel };
}
