import { describe, expect, it } from "vitest";
import { createSseParser, encodeEvent, HEARTBEAT, type AssistantEvent } from "./sse";

const ALL: AssistantEvent[] = [
  { type: "meta", model: "claude-haiku-5-5" },
  { type: "text", delta: "hola\nmundo" },
  { type: "tool_call", id: "t1", name: "search_songs", label: "Searching songs" },
  { type: "tool_result", id: "t1", ok: true, summary: "3 results" },
  { type: "navigate", path: "/commands" },
  { type: "confirm", id: "c1", title: "Skip track", lines: ["a", "b"], token: "tok.en", expiresAt: 1_790_000_000_000 },
  { type: "signin", reason: "Sign in to play music" },
  { type: "done", finishReason: "end", usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3 } },
  { type: "error", code: "rate_limited", message: "slow down", retryAfterSec: 30 },
];

function collect(chunks: string[]): AssistantEvent[] {
  const seen: AssistantEvent[] = [];
  const feed = createSseParser((e) => seen.push(e));
  for (const c of chunks) feed(c);
  return seen;
}

describe("encodeEvent", () => {
  it("writes `event: <type>` and `data: <json of the rest>` terminated by a blank line", () => {
    expect(encodeEvent({ type: "text", delta: "hi" })).toBe('event: text\ndata: {"delta":"hi"}\n\n');
  });

  it("keeps newlines inside the JSON so a frame is always exactly one data line", () => {
    const frame = encodeEvent({ type: "text", delta: "a\nb\r\nc d" });
    expect(frame.split("\n").filter((l) => l.startsWith("data:")).length).toBe(1);
    expect(frame.endsWith("\n\n")).toBe(true);
    expect(frame.slice(0, -2).includes("\n\n")).toBe(false);
    expect(frame.includes("\r")).toBe(false);
  });

  it("does not repeat the type inside the data payload", () => {
    const data = encodeEvent({ type: "meta", model: "m" }).split("\n")[1];
    expect(JSON.parse(data.slice("data: ".length))).toEqual({ model: "m" });
  });
});

describe("HEARTBEAT", () => {
  it("is an SSE comment frame", () => {
    expect(HEARTBEAT).toBe(": ping\n\n");
  });
});

describe("createSseParser", () => {
  it("round-trips every event through encode and the parser, across split chunks", () => {
    const events: AssistantEvent[] = [{ type: "meta", model: "m" }, { type: "text", delta: "a\nb" }, { type: "error", code: "timeout", message: "late" }];
    const seen: AssistantEvent[] = [];
    const feed = createSseParser((e) => seen.push(e));
    const wire = HEARTBEAT + events.map(encodeEvent).join("");
    for (let i = 0; i < wire.length; i += 7) feed(wire.slice(i, i + 7));
    expect(seen).toEqual(events);
  });

  it("round-trips every event type at every chunk size from 1 to 40", () => {
    const wire = HEARTBEAT + ALL.map(encodeEvent).join("") + HEARTBEAT;
    for (let size = 1; size <= 40; size++) {
      const chunks: string[] = [];
      for (let i = 0; i < wire.length; i += size) chunks.push(wire.slice(i, i + size));
      expect(collect(chunks), `chunk size ${size}`).toEqual(ALL);
    }
  });

  it("round-trips text containing every awkward character", () => {
    const delta = 'line1\nline2\r\nline3   "quoted" \\ back \u{1F600} data: x\n\nevent: fake';
    expect(collect([encodeEvent({ type: "text", delta })])).toEqual([{ type: "text", delta }]);
  });

  it("handles a whole stream delivered in a single chunk", () => {
    expect(collect([ALL.map(encodeEvent).join("")])).toEqual(ALL);
  });

  it("does not emit a frame until its terminating blank line arrives", () => {
    const seen: AssistantEvent[] = [];
    const feed = createSseParser((e) => seen.push(e));
    feed('event: text\ndata: {"delta":"hi"}\n');
    expect(seen).toEqual([]);
    feed("\n");
    expect(seen).toEqual([{ type: "text", delta: "hi" }]);
  });

  it("tolerates CRLF line endings, including a CRLF pair split across chunks", () => {
    const wire = 'event: text\r\ndata: {"delta":"hi"}\r\n\r\n';
    expect(collect([wire])).toEqual([{ type: "text", delta: "hi" }]);
    expect(collect(wire.split(""))).toEqual([{ type: "text", delta: "hi" }]);
  });

  it("ignores comment frames, including a comment inside a frame", () => {
    expect(collect([": ping\n\n", ": hello\n\n"])).toEqual([]);
    expect(collect(['event: text\n: ping\ndata: {"delta":"x"}\n\n'])).toEqual([{ type: "text", delta: "x" }]);
  });

  it("ignores unknown event types", () => {
    expect(collect(['event: banana\ndata: {"a":1}\n\n', encodeEvent({ type: "text", delta: "ok" })])).toEqual([{ type: "text", delta: "ok" }]);
  });

  it("skips a frame with malformed JSON and keeps parsing the next one", () => {
    expect(collect(["event: text\ndata: {not json\n\n", encodeEvent({ type: "text", delta: "ok" })])).toEqual([{ type: "text", delta: "ok" }]);
  });

  it("skips a frame with no data, or with a non-object payload", () => {
    expect(collect(["event: text\n\n", "event: text\ndata: 5\n\n", "event: text\ndata: null\n\n", "event: text\ndata: [1]\n\n"])).toEqual([]);
  });

  it("skips a frame with no event line", () => {
    expect(collect(['data: {"delta":"x"}\n\n'])).toEqual([]);
  });

  it("lets a payload `type` field not override the event name", () => {
    expect(collect(['event: text\ndata: {"type":"meta","delta":"x"}\n\n'])).toEqual([{ type: "text", delta: "x" }]);
  });

  it("tolerates a missing space after the colon", () => {
    expect(collect(['event:text\ndata:{"delta":"x"}\n\n'])).toEqual([{ type: "text", delta: "x" }]);
  });
});
