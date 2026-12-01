import { afterEach, describe, expect, it, vi } from "vitest";
import { createSseParser, type AssistantEvent } from "./sse";
import { createChatStream, SSE_HEADERS } from "./stream-response";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const decoder = new TextDecoder();

/** Lets queued promise callbacks (the run starting, a settled run closing the stream) happen. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("createChatStream", () => {
  it("is not aborted once the request body was read and the client keeps reading", async () => {
    let seen: AbortSignal | null = null;
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: async (emit, signal) => {
        seen = signal;
        emit({ type: "text", delta: "hi" });
      },
    });
    const text = await new Response(stream).text();
    expect(text).toContain("event: text");
    expect(seen!.aborted).toBe(false);
  });

  it("sends each event as one SSE frame, in order, and closes when the run settles", async () => {
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: async (emit) => {
        emit({ type: "meta", model: "claude-haiku-5-5" });
        emit({ type: "text", delta: "Hello\nthere" });
        emit({ type: "done", finishReason: "end", usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 } });
      },
    });
    const events: AssistantEvent[] = [];
    createSseParser((e) => events.push(e))(await new Response(stream).text());
    expect(events).toEqual([
      { type: "meta", model: "claude-haiku-5-5" },
      { type: "text", delta: "Hello\nthere" },
      { type: "done", finishReason: "end", usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 } },
    ]);
  });

  it("opens with a comment so the response headers leave at once", async () => {
    const stream = createChatStream({ requestSignal: new AbortController().signal, run: () => new Promise<void>(() => {}) });
    const reader = stream.getReader();
    const first = await reader.read();
    expect(decoder.decode(first.value)).toMatch(/^:/);
    await reader.cancel();
  });

  it("aborts the run when the client disconnects", async () => {
    let seen: AbortSignal | null = null;
    let release!: () => void;
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: (_e, signal) => {
        seen = signal;
        return new Promise<void>((r) => (release = r));
      },
    });
    const reader = stream.getReader();
    await reader.read().catch(() => {});
    await reader.cancel();
    expect(seen!.aborted).toBe(true);
    release();
  });

  it("aborts the run when the request signal fires", async () => {
    const request = new AbortController();
    let seen: AbortSignal | null = null;
    let release!: () => void;
    const stream = createChatStream({
      requestSignal: request.signal,
      run: (_e, signal) => {
        seen = signal;
        return new Promise<void>((r) => (release = r));
      },
    });
    const reader = stream.getReader();
    await reader.read();
    await flush();
    expect(seen!.aborted).toBe(false);
    request.abort();
    expect(seen!.aborted).toBe(true);
    // The stream ends instead of waiting on a run nobody is listening to.
    expect((await reader.read()).done).toBe(true);
    release();
  });

  it("starts the run already aborted when the request was gone before the stream opened", async () => {
    const request = new AbortController();
    request.abort();
    let seen: AbortSignal | null = null;
    const stream = createChatStream({
      requestSignal: request.signal,
      run: async (_e, signal) => {
        seen = signal;
      },
    });
    await new Response(stream).text();
    expect(seen!.aborted).toBe(true);
  });

  it("sends heartbeats while the run is quiet", async () => {
    vi.useFakeTimers();
    const stream = createChatStream({ requestSignal: new AbortController().signal, heartbeatMs: 15_000, run: () => new Promise<void>(() => {}) });
    const reader = stream.getReader();
    const opening = decoder.decode((await reader.read()).value);
    expect(opening).not.toContain(": ping");

    vi.advanceTimersByTime(14_999);
    vi.advanceTimersByTime(1);
    expect(decoder.decode((await reader.read()).value)).toBe(": ping\n\n");
    vi.advanceTimersByTime(15_000);
    expect(decoder.decode((await reader.read()).value)).toBe(": ping\n\n");
    await reader.cancel();
  });

  it("stops the heartbeat once the run has settled", async () => {
    vi.useFakeTimers();
    const stream = createChatStream({ requestSignal: new AbortController().signal, heartbeatMs: 15_000, run: async () => {} });
    const reader = stream.getReader();
    for (;;) if ((await reader.read()).done) break;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores events once the client is gone, without throwing", async () => {
    let emit!: (e: AssistantEvent) => void;
    let release!: () => void;
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: (e) => {
        emit = e;
        return new Promise<void>((r) => (release = r));
      },
    });
    const reader = stream.getReader();
    await reader.read();
    await flush();
    await reader.cancel();
    expect(() => emit({ type: "text", delta: "late" })).not.toThrow();
    release();
    await flush();
  });

  it("ignores events after the run has settled", async () => {
    let emit!: (e: AssistantEvent) => void;
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: async (e) => {
        emit = e;
      },
    });
    const text = await new Response(stream).text();
    expect(() => emit({ type: "text", delta: "late" })).not.toThrow();
    expect(text).not.toContain("late");
  });

  it("ends a run that throws with an upstream error event, never the error's text", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: async (emit) => {
        emit({ type: "text", delta: "partial" });
        throw new Error("secret user text");
      },
    });
    const events: AssistantEvent[] = [];
    const text = await new Response(stream).text();
    createSseParser((e) => events.push(e))(text);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "upstream" });
    expect(text).not.toContain("secret user text");
    expect(warn).toHaveBeenCalled();
  });

  it("does not report or log a run that fails after the client left", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let reject!: (e: Error) => void;
    const stream = createChatStream({
      requestSignal: new AbortController().signal,
      run: () => new Promise<void>((_r, j) => (reject = j)),
    });
    const reader = stream.getReader();
    await reader.read();
    await flush();
    await reader.cancel();
    reject(new Error("aborted"));
    await flush();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("SSE_HEADERS", () => {
  it("are the event-stream headers proxies need to pass events through unbuffered", () => {
    expect(SSE_HEADERS).toMatchObject({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
  });
});
