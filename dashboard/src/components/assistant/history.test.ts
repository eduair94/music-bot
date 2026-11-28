import { describe, expect, it } from "vitest";
import { parseChatRequest } from "../../lib/assistant/validate";
import { buildOutgoing, confirmNote, loadHistory, saveHistory, STORAGE_KEY, type ConfirmCard, type UiMessage } from "./history";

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

describe("loadHistory and saveHistory", () => {
  it("survives broken or blocked storage", () => {
    expect(loadHistory({ getItem: () => "{not json" })).toEqual([]);
    expect(loadHistory({ getItem: () => { throw new Error("blocked"); } })).toEqual([]);
    expect(() => saveHistory({ setItem: () => { throw new Error("quota"); } }, [])).not.toThrow();
  });

  it("handles missing storage and an empty key", () => {
    expect(loadHistory(null)).toEqual([]);
    expect(loadHistory({ getItem: () => null })).toEqual([]);
    expect(() => saveHistory(null, [user("x")])).not.toThrow();
  });

  it("round-trips through the right key and keeps the last 30", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const msgs: UiMessage[] = Array.from({ length: 45 }, (_, i) => (i % 2 ? bot(`a${i}`) : user(`u${i}`)));
    saveHistory(storage, msgs);
    expect([...store.keys()]).toEqual([STORAGE_KEY]);
    expect(STORAGE_KEY).toBe("bypass_assistant_v1");
    const back = loadHistory(storage);
    expect(back).toHaveLength(30);
    expect(back[0].text).toBe("a15");
    expect(back[29].text).toBe("u44");
  });

  it("does not save a blank assistant placeholder", () => {
    let saved = "";
    saveHistory({ setItem: (_k, v) => void (saved = v) }, [user("hi"), bot("")]);
    expect(JSON.parse(saved)).toHaveLength(1);
  });

  it("ignores anything that is not a well-formed message", () => {
    const raw = JSON.stringify([
      user("ok"),
      null,
      42,
      { id: "x", role: "system", text: "no" },
      { id: "y", role: "user", text: 7 },
      { role: "user", text: "no id" },
      { id: "z", role: "assistant", text: "fine", tools: [{ id: "t1", name: "player", label: "Skipping", state: "ok" }, { nope: 1 }], notes: ["n", 3] },
    ]);
    const out = loadHistory({ getItem: () => raw });
    expect(out.map((m) => m.id)).toEqual(["ok", "z"]);
    expect(out[1].tools).toEqual([{ id: "t1", name: "player", label: "Skipping", state: "ok" }]);
    expect(out[1].notes).toEqual(["n"]);
  });

  it("settles what was in flight when the page went away", () => {
    const raw = JSON.stringify([
      user("go"),
      bot("working", {
        tools: [{ id: "t", name: "player", label: "Playing", state: "running" }],
        confirms: [card({ id: "c1", state: "running", expiresAt: 5000 }), card({ id: "c2", state: "pending", expiresAt: 500 }), card({ id: "c3", state: "pending", expiresAt: 5000 })],
      }),
    ]);
    const out = loadHistory({ getItem: () => raw }, 1000);
    expect(out[1].tools?.[0].state).toBe("error");
    expect(out[1].confirms?.map((c) => c.state)).toEqual(["failed", "expired", "pending"]);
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

  it("keeps a handled card and a sign-in chip across page loads", () => {
    const raw = JSON.stringify([
      user("go"),
      bot("ok", {
        tools: [{ id: "t", name: "player", label: "Skipping", state: "signin", summary: "Sign in first." }],
        confirms: [card({ id: "c1", state: "handled", outcome: undefined })],
      }),
    ]);
    const out = loadHistory({ getItem: () => raw }, 1000);
    expect(out[1].confirms?.[0].state).toBe("handled");
    expect(out[1].tools?.[0].state).toBe("signin");
  });
});
