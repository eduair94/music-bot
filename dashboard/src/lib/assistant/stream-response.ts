/**
 * The chat route's response body: a Server-Sent Events stream around one
 * agent turn.
 *
 * The client leaving is detected from the response side (the reader cancels
 * the stream) or from `request.signal`, never from the request body ending:
 * the body has been read in full long before the turn is over. Either one
 * aborts the signal the run gets; a run that finishes on its own is never
 * aborted. A comment goes out first so the headers leave at once, then one
 * every `heartbeatMs` so proxies keep the connection open.
 *
 * Pure: no `server-only`, no `@/` imports.
 */

import { encodeEvent, HEARTBEAT, type AssistantEvent } from "./sse";

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

/** First bytes of every stream: a comment the parser ignores. */
const OPENING = ": open\n\n";
const UPSTREAM_ERROR: AssistantEvent = { type: "error", code: "upstream", message: "Something went wrong on our side. Try again." };

export function createChatStream(opts: {
  run: (emit: (e: AssistantEvent) => void, signal: AbortSignal) => Promise<void>;
  requestSignal: AbortSignal;
  heartbeatMs?: number;
}): ReadableStream<Uint8Array> {
  const { run, requestSignal, heartbeatMs = 15_000 } = opts;
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

  /** Ends the stream once: no more writes, no heartbeat, no listener left on the request. */
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    requestSignal.removeEventListener("abort", onClientGone);
    try {
      controllerRef?.close();
    } catch {
      // Already closed or cancelled.
    }
  };

  /** The visitor left: stop the turn, then end the stream without waiting for it. */
  function onClientGone() {
    abort.abort();
    close();
  }

  const send = (chunk: string) => {
    if (closed) return;
    try {
      controllerRef?.enqueue(encoder.encode(chunk));
    } catch {
      // The stream went away under us: treat it as the client leaving.
      onClientGone();
    }
  };

  /** Never throws; a no-op once the client is gone or the stream has closed. */
  const emit = (event: AssistantEvent) => {
    if (closed || abort.signal.aborted) return;
    let frame: string;
    try {
      frame = encodeEvent(event);
    } catch {
      return;
    }
    send(frame);
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      if (requestSignal.aborted) abort.abort();
      else requestSignal.addEventListener("abort", onClientGone, { once: true });

      send(OPENING);
      heartbeat = setInterval(() => send(HEARTBEAT), heartbeatMs);

      // Not returned: the run must not hold up `start`, and its outcome only ends the stream.
      void Promise.resolve()
        .then(() => run(emit, abort.signal))
        .catch((error: unknown) => {
          if (abort.signal.aborted) return; // a client that left gets nothing, and an abort is not worth a log line
          // The error's name only, never its message: it may carry what the visitor typed.
          console.warn("[assistant] chat turn threw:", error instanceof Error ? error.name : typeof error);
          emit(UPSTREAM_ERROR);
        })
        .finally(close);
    },
    cancel() {
      onClientGone();
    },
  });
}
