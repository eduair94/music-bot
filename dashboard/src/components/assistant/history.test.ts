import { describe, expect, it } from "vitest";
import { parseChatRequest } from "../../lib/assistant/validate";
import { buildOutgoing, confirmNote, loadLegacyHistory, type ConfirmCard, type UiMessage } from "./history";

const card = (over: Partial<ConfirmCard> = {}): ConfirmCard => ({ id: "c", title: "Max volume 100 → 80", lines: [], token: "t", expiresAt: 0, state: "done", outcome: "done", ...over });
const user = (text: string, id = text): UiMessage => ({ id, role: "user", text });
const bot = (text: string, extra: Partial<UiMessage> = {}): UiMessage => ({ id: `a-${text}`, role: "assistant", text, ...extra });

describe("buildOutgoing", () => {
  it("always builds a body the server accepts, even after a long chat", () => {
    const long: UiMessage[] = Array.from({ length: 40 }, (_, i) => ({
      id: String(i),
      role: i % 2 ? "assistant" : "user",
      text: "x".repeat(i % 2 ? 3000 : 900),
      notes: i % 2 ? ["[confirmed: Max volume 100 → 80 — done]"] : undefined,
    }));
    const out = buildOutgoing(long);
    expect(parseChatRequest({ messages: out, context: { path: "/" } }).ok).toBe(true);
    expect(out.length).toBeLessThanOrEqual(10);
  });

  it("passes a plain exchange through", () => {
    expect(buildOutgoing([user("hi"), bot("hello"), user("skip")])).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "skip" },
    ]);
  });

  it("appends the confirm notes to the assistant text with a space", () => {
    const out = buildOutgoing([user("volume 80"), bot("Confirm?", { notes: ["[confirmed: Max volume 100 → 80 — done]"] }), user("ok")]);
    expect(out[1]).toEqual({ role: "assistant", content: "Confirm? [confirmed: Max volume 100 → 80 — done]" });
  });

  it("keeps the notes when the answer is cut to fit", () => {
    const note = "[confirmed: Max volume 100 → 80 — done]";
    const out = buildOutgoing([user("a"), bot("y".repeat(3000), { notes: [note] }), user("b")]);
    expect(out[1].content.length).toBeLessThanOrEqual(1500);
    expect(out[1].content.endsWith(note)).toBe(true);
  });

  it("drops an assistant message with no text and no notes, then merges the two user messages (R4)", () => {
    const out = buildOutgoing([user("first"), bot(""), user("second")]);
    expect(out).toEqual([{ role: "user", content: "first\nsecond" }]);
    const spaces = buildOutgoing([user("first"), bot("   \n"), user("second")]);
    expect(spaces).toEqual([{ role: "user", content: "first\nsecond" }]);
  });

  it("keeps an assistant message that has only notes", () => {
    const out = buildOutgoing([user("a"), bot("", { notes: ["[cancelled: X]"] }), user("b")]);
    expect(out[1]).toEqual({ role: "assistant", content: "[cancelled: X]" });
  });

  it("drops leading assistant messages and a trailing one", () => {
    const out = buildOutgoing([bot("welcome"), user("hi"), bot("hello")]);
    expect(out).toEqual([{ role: "user", content: "hi" }]);
  });

  it("returns nothing when there is no user message", () => {
    expect(buildOutgoing([])).toEqual([]);
    expect(buildOutgoing([bot("hello")])).toEqual([]);
  });

  it("merges two user messages that are too long together, keeping the newest whole", () => {
    const out = buildOutgoing([user("a".repeat(700)), user("b".repeat(700))]);
    expect(out).toHaveLength(1);
    expect(out[0].content.length).toBeLessThanOrEqual(1000);
    expect(out[0].content.endsWith("b".repeat(700))).toBe(true);
    expect(parseChatRequest({ messages: out, context: { path: "/" } }).ok).toBe(true);
  });

  it("never cuts a surrogate pair in half", () => {
    const out = buildOutgoing([user("u"), bot("🎵".repeat(1000)), user("v")]);
    for (const m of out) expect(m.content).toBe(m.content.toWellFormed());
    const merged = buildOutgoing([user("🎵".repeat(600)), user("🎵".repeat(600))]);
    expect(merged[0].content).toBe(merged[0].content.toWellFormed());
    expect(merged[0].content.length).toBeLessThanOrEqual(1000);
  });

  it("keeps the newest messages and stays inside the total cap", () => {
    const msgs: UiMessage[] = [];
    for (let i = 0; i < 12; i++) msgs.push(user("u".repeat(1000), `u${i}`), bot("a".repeat(1500), { id: `a${i}` }));
    msgs.push(user("last"));
    const out = buildOutgoing(msgs);
    expect(out[0].role).toBe("user");
    expect(out[out.length - 1]).toEqual({ role: "user", content: "last" });
    expect(out.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(12_000);
    expect(parseChatRequest({ messages: out, context: { path: "/" } }).ok).toBe(true);
  });

  it("skips blank user messages", () => {
    expect(buildOutgoing([user("  "), user("real")])).toEqual([{ role: "user", content: "real" }]);
  });
});

describe("buildOutgoing with chats that were cut and reopened", () => {
  it("adds the note to the question being asked, inside the server's cap", () => {
    expect(buildOutgoing([user("skip it")], "[ran: Skipped]")).toEqual([{ role: "user", content: "skip it [ran: Skipped]" }]);
    const long = buildOutgoing([user("x".repeat(1000))], "[ran: Skipped]");
    expect(long[0].content).toHaveLength(1000);
    expect(long[0].content.endsWith("[ran: Skipped]")).toBe(true);
    expect(parseChatRequest({ messages: long, context: { path: "/" } }).ok).toBe(true);
  });

  it("tells the model about cards nobody pressed in time and cards whose result was lost", () => {
    const out = buildOutgoing([user("a"), bot("ok", { confirms: [card({ id: "c1", title: "Volume 80", state: "expired" }), card({ id: "c2", title: "Delete Gym", state: "unknown" })] }), user("b")]);
    expect(out[1].content).toContain("[expired: Volume 80");
    expect(out[1].content).toContain("[confirm sent, result unknown: Delete Gym]");
  });

  it("says each card's outcome once", () => {
    const out = buildOutgoing([user("a"), bot("ok", { confirms: [card({ title: "Volume 80", state: "expired" })], notes: ["[expired: Volume 80]"] }), user("b")]);
    expect(out[1].content.match(/Volume 80/g)).toHaveLength(1);
  });
});

describe("loadLegacyHistory (the one conversation older versions kept)", () => {
  const load = (messages: unknown, now?: number) => loadLegacyHistory({ getItem: () => (typeof messages === "string" ? messages : JSON.stringify(messages)) }, now);

  it("survives broken, blocked, missing and empty storage", () => {
    expect(load("{not json")).toEqual([]);
    expect(load({ not: "a list" })).toEqual([]);
    expect(loadLegacyHistory({ getItem: () => { throw new Error("blocked"); } })).toEqual([]);
    expect(loadLegacyHistory(null)).toEqual([]);
    expect(loadLegacyHistory({ getItem: () => null })).toEqual([]);
  });

  it("reads the key they wrote", () => {
    const asked: string[] = [];
    loadLegacyHistory({ getItem: (k) => { asked.push(k); return null; } });
    expect(asked).toEqual(["bypass_assistant_v1"]);
  });

  it("gives every answer its question's id and every message a time, in order", () => {
    const out = load([bot("no question before it"), user("q1", "u1"), bot("a1", { id: "x" }), user("q2", "u2"), bot("a2", { id: "y" })], 1000);
    expect(out.map((m) => m.id)).toEqual(["u1", "u1:a", "u2", "u2:a"]);
    const times = out.map((m) => m.at ?? 0);
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(times[3]).toBeLessThan(1000);
  });

  it("ignores anything that is not a well-formed message", () => {
    const out = load([
      user("ok"),
      null,
      42,
      { id: "x", role: "system", text: "no" },
      { id: "y", role: "user", text: 7 },
      { role: "user", text: "no id" },
      { id: "z", role: "assistant", text: "fine", tools: [{ id: "t1", name: "player", label: "Skipping", state: "ok" }, { nope: 1 }], notes: ["n", 3] },
      bot(""),
    ]);
    expect(out.map((m) => m.id)).toEqual(["ok", "ok:a"]);
    expect(out[1].tools).toEqual([{ id: "t1", name: "player", label: "Skipping", state: "ok" }]);
    expect(out[1].notes).toEqual(["n"]);
  });

  it("settles what was in flight, so no old card can be pressed", () => {
    const out = load(
      [
        user("go"),
        bot("working", {
          tools: [{ id: "t", name: "player", label: "Playing", state: "running" }],
          confirms: [card({ id: "c1", state: "running", expiresAt: 5000 }), card({ id: "c2", state: "pending", expiresAt: 500 }), card({ id: "c3", state: "pending", expiresAt: 5000 }), card({ id: "c4", state: "handled" })],
        }),
      ],
      1000,
    );
    expect(out[1].tools?.[0].state).toBe("error");
    expect(out[1].confirms?.map((c) => c.state)).toEqual(["unknown", "expired", "expired", "handled"]);
    expect(out[1].confirms?.some((c) => c.token)).toBe(false);
  });
});

describe("confirmNote", () => {
  it("writes confirm and cancel notes", () => {
    expect(confirmNote({ id: "c", title: "Max volume 100 → 80", lines: [], token: "t", expiresAt: 0, state: "done", outcome: "done" })).toBe("[confirmed: Max volume 100 → 80 — done]");
    expect(confirmNote({ id: "c", title: "Delete playlist “Gym”", lines: [], token: "t", expiresAt: 0, state: "cancelled" })).toBe("[cancelled: Delete playlist “Gym”]");
  });

  it("writes a confirmed note without an outcome, and failed or expired notes", () => {
    expect(confirmNote(card({ outcome: undefined }))).toBe("[confirmed: Max volume 100 → 80]");
    expect(confirmNote(card({ state: "failed", outcome: "Not allowed" }))).toBe("[failed: Max volume 100 → 80 — Not allowed]");
    expect(confirmNote(card({ state: "expired", outcome: undefined }))).toBe("[expired: Max volume 100 → 80]");
    expect(confirmNote(card({ state: "unknown", outcome: undefined }))).toBe("[confirm sent, result unknown: Max volume 100 → 80]");
  });

  it("writes nothing for a card that has not been decided", () => {
    expect(confirmNote(card({ state: "pending" }))).toBe("");
    expect(confirmNote(card({ state: "running" }))).toBe("");
  });
});

describe("already-handled cards (final review I)", () => {
  it("notes a card used before as already handled, never as confirmed", () => {
    expect(confirmNote(card({ state: "handled", outcome: undefined }))).toBe("[already handled: Max volume 100 → 80]");
    expect(confirmNote(card({ state: "handled", outcome: "Already confirmed." }))).toBe("[already handled: Max volume 100 → 80]");
  });
});
