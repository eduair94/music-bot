import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCredits } from "../../shared/ai/claudeCredits";

type Script = {
  /** Listener calls to replay, in order, before finalMessage settles. */
  events?: Array<["streamEvent", unknown] | ["text", string]>;
  /** Runs after the events, just before settling (e.g. to fire an AbortController). */
  before?: () => void;
  currentMessage?: unknown;
  message?: unknown;
  error?: unknown;
};

function fakeStream(script: Script) {
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};
  const fake: any = {
    currentMessage: script.currentMessage,
    on(event: string, fn: (...args: any[]) => void) {
      (listeners[event] ??= []).push(fn);
      return fake;
    },
    abort: vi.fn(),
    async finalMessage() {
      for (const [event, payload] of script.events ?? []) listeners[event]?.forEach((fn) => fn(payload));
      script.before?.();
      if (script.error) throw script.error;
      return script.message;
    }
  };
  return fake;
}

const message = (text: string, usage: Record<string, number> = { input_tokens: 100, output_tokens: 50 }) => ({
  model: "claude-haiku-5-5",
  stop_reason: "end_turn",
  usage,
  content: [{ type: "text", text }]
});

describe("ClaudeCredits.streamMessage", () => {
  const keys = [
    { label: "a", apiKey: "ka" },
    { label: "b", apiKey: "kb" }
  ];
  const req = { feature: "site_assistant", body: { model: "claude-haiku-5-5", max_tokens: 1024 } };
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  function setup(scripts: Record<string, Script>) {
    const calls: string[] = [];
    const streamCalls: Array<{ body: unknown; opts: any }> = [];
    const store = { spendByKey: vi.fn(async () => ({})), record: vi.fn(async () => undefined) };
    const credits = new ClaudeCredits({
      keys,
      store,
      makeClient: (apiKey) =>
        ({
          beta: {
            messages: {
              stream: (body: unknown, opts: any) => {
                calls.push(apiKey);
                streamCalls.push({ body, opts });
                return fakeStream(scripts[apiKey]);
              }
            }
          }
        }) as any
    });
    return { credits, store, calls, streamCalls };
  }

  it("rotates to the next key when a key fails before any event", async () => {
    const { credits, store, calls } = setup({
      ka: { error: { status: 429, message: "rate limited" } },
      kb: { events: [["streamEvent", { type: "message_start" }]], message: message("hi") }
    });
    const r = await credits.streamMessage(req);
    expect(r.key).toBe("b");
    expect(calls).toEqual(["ka", "kb"]);
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ key: "b", feature: "site_assistant" }));
  });

  it("surfaces an error after the first event and never replays it on another key", async () => {
    const { credits, calls } = setup({
      ka: { events: [["streamEvent", { type: "message_start" }]], error: { status: 429, message: "rate limited" } },
      kb: { message: message("hi") }
    });
    await expect(credits.streamMessage(req)).rejects.toMatchObject({ reason: "error" });
    expect(calls).toEqual(["ka"]);
    expect(warn).toHaveBeenCalledWith("[ClaudeCredits] site_assistant failed on a:", "rate limited");
  });

  it("records partial usage and reports aborted when the signal fires", async () => {
    const ctl = new AbortController();
    const { credits, store, calls } = setup({
      ka: {
        events: [["streamEvent", { type: "message_start" }]],
        currentMessage: { model: "claude-haiku-5-5", usage: { input_tokens: 1000, output_tokens: 20 } },
        before: () => ctl.abort(),
        error: { name: "APIUserAbortError", message: "Request was aborted." }
      },
      kb: { message: message("hi") }
    });
    await expect(credits.streamMessage({ ...req, signal: ctl.signal })).rejects.toMatchObject({ reason: "aborted" });
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: 1000, outputTokens: 20 }));
    // An abort is the caller's choice: no second key is tried.
    expect(calls).toEqual(["ka"]);
  });

  it("forwards text deltas and reports cache reads", async () => {
    const { credits } = setup({
      ka: {
        events: [
          ["streamEvent", { type: "content_block_delta" }],
          ["text", "Hola"],
          ["streamEvent", { type: "content_block_delta" }],
          ["text", " mundo"]
        ],
        message: message("Hola mundo", { input_tokens: 50, cache_read_input_tokens: 4000, output_tokens: 10 })
      },
      kb: { message: message("unused") }
    });
    const deltas: string[] = [];
    const r = await credits.streamMessage({ ...req, onText: (d) => deltas.push(d) });
    expect(deltas).toEqual(["Hola", " mundo"]);
    expect(r.cacheReadTokens).toBe(4000);
    expect(r.inputTokens).toBe(4050);
    expect(r.outputTokens).toBe(10);
    expect(r.message.content[0].text).toBe("Hola mundo");
  });

  it("hands the body, signal and timeout to the SDK", async () => {
    const ctl = new AbortController();
    const { credits, streamCalls } = setup({ ka: { message: message("hi") }, kb: { message: message("hi") } });
    await credits.streamMessage({ ...req, signal: ctl.signal, timeoutMs: 45_000 });
    expect(streamCalls[0].body).toEqual(req.body);
    expect(streamCalls[0].opts).toEqual({ signal: ctl.signal, timeout: 45_000 });
  });

  it("leaves the timeout key out when none is given (the SDK rejects `timeout: undefined`)", async () => {
    const ctl = new AbortController();
    const { credits, streamCalls } = setup({ ka: { message: message("hi") }, kb: { message: message("hi") } });
    await credits.streamMessage({ ...req, signal: ctl.signal });
    expect(Object.prototype.hasOwnProperty.call(streamCalls[0].opts, "timeout")).toBe(false);
    expect(streamCalls[0].opts).toEqual({ signal: ctl.signal });
  });

  it("throws unconfigured with no keys", async () => {
    const store = { spendByKey: vi.fn(async () => ({})), record: vi.fn(async () => undefined) };
    await expect(new ClaudeCredits({ keys: [], store }).streamMessage(req)).rejects.toMatchObject({ reason: "unconfigured" });
  });
});
