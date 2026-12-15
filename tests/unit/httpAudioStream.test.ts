import { PassThrough } from "stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { audioContentProblem, openHttpAudioStream, type HttpAudioOptions } from "../../services/httpAudioStream";

/** A response body the test writes into by hand. */
function controlledBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  return {
    stream,
    write: (text: string | Buffer) => controller.enqueue(typeof text === "string" ? new TextEncoder().encode(text) : new Uint8Array(text)),
    end: () => controller.close(),
    error: (error: Error) => controller.error(error)
  };
}

function response(body: ReadableStream<Uint8Array> | null, headers: Record<string, string> = { "content-type": "audio/mpeg" }, status = 200) {
  return new Response(body, { status, headers });
}

function collect(stream: PassThrough): Promise<{ data: string; error: Error | null }> {
  return new Promise((resolve) => {
    let data = "";
    stream.on("data", (c: Buffer) => (data += c.toString()));
    stream.on("end", () => resolve({ data, error: null }));
    stream.on("error", (error) => resolve({ data, error }));
  });
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function options(overrides: Partial<HttpAudioOptions>): HttpAudioOptions {
  return { live: false, highWaterMark: 1024 * 1024, label: "test", reconnectDelayMs: 1, ...overrides };
}

afterEach(() => vi.useRealTimers());

describe("audioContentProblem", () => {
  it("lets audio through and names what is not audio", () => {
    expect(audioContentProblem("audio/mpeg")).toBeNull();
    expect(audioContentProblem("audio/aacp")).toBeNull();
    expect(audioContentProblem("application/ogg")).toBeNull();
    expect(audioContentProblem("application/octet-stream")).toBeNull();
    expect(audioContentProblem(null)).toBeNull();
    expect(audioContentProblem("text/html; charset=utf-8")).toMatch(/text\/html/);
    expect(audioContentProblem("application/vnd.apple.mpegurl")).toMatch(/playlist/);
    expect(audioContentProblem("audio/x-mpegurl")).toMatch(/playlist/);
    expect(audioContentProblem("audio/x-scpls")).toMatch(/playlist/);
  });
});

describe("openHttpAudioStream", () => {
  it("streams a file to its end and follows the source given later", async () => {
    const body = controlledBody();
    const fetch = vi.fn(async () => response(body.stream));
    const out = openHttpAudioStream(async () => "https://cdn.example/episode.mp3", options({ fetch }));
    const done = collect(out);
    await tick();
    body.write("abc");
    body.write("def");
    body.end();
    expect(await done).toEqual({ data: "abcdef", error: null });
    expect(fetch).toHaveBeenCalledWith("https://cdn.example/episode.mp3", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("fails (so the player reports it) when the server refuses", async () => {
    const fetch = vi.fn(async () => response(null, { "content-type": "text/html" }, 404));
    const result = await collect(openHttpAudioStream("https://radio.example/gone", options({ fetch })));
    expect(result.error?.message).toMatch(/HTTP 404/);
  });

  it("fails on a page or a playlist instead of audio", async () => {
    const fetch = vi.fn(async () => response(controlledBody().stream, { "content-type": "text/html" }));
    const result = await collect(openHttpAudioStream("https://radio.example/", options({ fetch })));
    expect(result.error?.message).toMatch(/not audio/);
  });

  // A station or feed can name (or redirect to) an address inside our network.
  it("refuses an address on this machine or a private network by default", async () => {
    for (const url of ["http://127.0.0.1:9/stream", "http://169.254.169.254/latest/meta-data/"]) {
      const { error } = await collect(openHttpAudioStream(url, options({})));
      expect(error?.message).toMatch(/private address/);
    }
  });

  it("fails when the source cannot be found", async () => {
    const result = await collect(openHttpAudioStream(async () => Promise.reject(new Error("station is gone")), options({ fetch: vi.fn() })));
    expect(result.error?.message).toBe("station is gone");
  });

  it("fails an empty file", async () => {
    const body = controlledBody();
    const out = openHttpAudioStream("https://cdn.example/empty.mp3", options({ fetch: async () => response(body.stream) }));
    const done = collect(out);
    await tick();
    body.end();
    expect((await done).error?.message).toMatch(/no audio/);
  });

  it("fails a file whose download breaks off", async () => {
    const body = controlledBody();
    const out = openHttpAudioStream("https://cdn.example/a.mp3", options({ fetch: async () => response(body.stream) }));
    const done = collect(out);
    await tick();
    body.write("abc");
    body.error(new Error("socket hang up"));
    const result = await done;
    expect(result.data).toBe("abc");
    expect(result.error?.message).toMatch(/socket hang up/);
  });

  it("reopens a live station that drops the connection, in the same stream", async () => {
    const first = controlledBody();
    const second = controlledBody();
    const fetch = vi.fn().mockResolvedValueOnce(response(first.stream)).mockResolvedValueOnce(response(second.stream));
    const out = openHttpAudioStream("https://radio.example/live", options({ live: true, fetch }));
    let data = "";
    out.on("data", (c: Buffer) => (data += c.toString()));
    await tick();
    first.write("one");
    first.end();
    await tick();
    await tick();
    second.write("two");
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(data).toBe("onetwo");
    out.destroy();
  });

  it("gives a live station up after it keeps failing, with an error", async () => {
    const fetch = vi.fn(async () => {
      const body = controlledBody();
      body.write("x");
      body.end();
      return response(body.stream);
    });
    const result = await collect(openHttpAudioStream("https://radio.example/flaky", options({ live: true, fetch, reconnects: 2 })));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(result.error?.message).toMatch(/stopped sending audio/);
  });

  it("fails a station that goes silent", async () => {
    const body = controlledBody();
    const out = openHttpAudioStream("https://radio.example/stalled", options({ live: true, idleTimeoutMs: 30, reconnects: 0, fetch: async () => response(body.stream) }));
    const done = collect(out);
    await tick();
    body.write("abc");
    const result = await done;
    expect(result.error?.message).toMatch(/no audio for/);
  });

  it("drops old live audio instead of holding the connection when nobody reads", async () => {
    const body = controlledBody();
    const out = openHttpAudioStream("https://radio.example/live", options({ live: true, highWaterMark: 4, fetch: async () => response(body.stream) }));
    await tick();
    for (let i = 0; i < 20; i++) body.write("0123456789");
    await tick();
    // Nobody reads: the buffer holds about two high-water marks, the rest is dropped.
    expect(out.readableLength + out.writableLength).toBeLessThanOrEqual(30);
    out.destroy();
  });

  it("passes ICY titles to onTitle and keeps them out of the audio", async () => {
    const body = controlledBody();
    const titles: string[] = [];
    const fetch = vi.fn(async () => response(body.stream, { "content-type": "audio/mpeg", "icy-metaint": "4" }));
    const out = openHttpAudioStream("https://radio.example/live", options({ live: true, fetch, onTitle: (t) => titles.push(t) }));
    let data = "";
    out.on("data", (c: Buffer) => (data += c.toString()));
    await tick();
    const meta = Buffer.alloc(33);
    meta[0] = 2;
    Buffer.from("StreamTitle='Hi';").copy(meta, 1);
    body.write(Buffer.concat([Buffer.from("abcd"), meta, Buffer.from("efgh"), Buffer.from([0])]));
    await tick();
    expect(data).toBe("abcdefgh");
    expect(titles).toEqual(["Hi"]);
    expect(fetch).toHaveBeenCalledWith("https://radio.example/live", expect.objectContaining({ headers: expect.objectContaining({ "Icy-MetaData": "1" }) }));
    out.destroy();
  });

  it("stops downloading once its reader is gone", async () => {
    const body = controlledBody();
    let signal: AbortSignal | undefined;
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return response(body.stream);
    });
    const out = openHttpAudioStream("https://radio.example/live", options({ live: true, fetch }));
    await tick();
    body.write("abc");
    await tick();
    out.destroy();
    await tick();
    expect(signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
