import { describe, expect, it } from "vitest";
import { createSseParser, encodeEvent, type AssistantEvent } from "../../lib/assistant/sse";
import { addNote, alreadyRanNote, applyEvent, confirmOutcome, contextPath, dropBlankTail, findCard, httpFailure, newId, patchCard, prepareRetry, retryAnswer, settleRunning } from "./chatState";
import type { ConfirmCard, UiMessage } from "./history";

const user = (text: string): UiMessage => ({ id: `u-${text}`, role: "user", text });
const bot = (text = "", extra: Partial<UiMessage> = {}): UiMessage => ({ id: "a1", role: "assistant", text, ...extra });
const COPY = { done: "Done.", failed: "That did not go through. Ask again." };
const card = (over: Partial<ConfirmCard> = {}): ConfirmCard => ({ id: "c1", title: "Max volume 100 → 80", lines: ["a"], token: "tok", expiresAt: 9, state: "pending", ...over });

describe("applyEvent", () => {
  it("appends text deltas to the last assistant message without touching the others", () => {
    const first = [user("hi"), bot("Hel")];
    const next = applyEvent(first, { type: "text", delta: "lo" });
    expect(next[1].text).toBe("Hello");
    expect(first[1].text).toBe("Hel");
    expect(next[0]).toBe(first[0]);
  });

  it("adds a running chip for a tool call and resolves it on the result", () => {
    let m = applyEvent([user("skip"), bot()], { type: "tool_call", id: "t1", name: "player", label: "Skipping the song" });
    expect(m[1].tools).toEqual([{ id: "t1", name: "player", label: "Skipping the song", state: "running" }]);
    m = applyEvent(m, { type: "tool_result", id: "t1", ok: true, summary: "Skipped." });
    expect(m[1].tools).toEqual([{ id: "t1", name: "player", label: "Skipping the song", state: "ok", summary: "Skipped." }]);
    m = applyEvent(m, { type: "tool_call", id: "t2", name: "player", label: "Volume" });
    m = applyEvent(m, { type: "tool_result", id: "t2", ok: false, summary: "Not allowed." });
    expect(m[1].tools?.map((t) => t.state)).toEqual(["ok", "error"]);
  });

  it("shows a tool that needs sign-in as a neutral chip, not a failure (final review O)", () => {
    let m = applyEvent([user("skip"), bot()], { type: "tool_call", id: "t1", name: "player", label: "Controlling the player" });
    m = applyEvent(m, { type: "tool_result", id: "t1", ok: false, summary: "The visitor is not signed in; a sign-in prompt was shown.", signIn: true });
    expect(m[1].tools?.[0]).toMatchObject({ id: "t1", state: "signin" });
    // A failure without the flag is still a failure.
    m = applyEvent(m, { type: "tool_call", id: "t2", name: "player", label: "Controlling the player" });
    m = applyEvent(m, { type: "tool_result", id: "t2", ok: false, summary: "Nothing is playing" });
    expect(m[1].tools?.map((t) => t.state)).toEqual(["signin", "error"]);
  });

  it("ignores a result for a chip it never saw and a repeated call id", () => {
    const base = [user("x"), bot()];
    expect(applyEvent(base, { type: "tool_result", id: "nope", ok: true, summary: "s" })).toBe(base);
    let m = applyEvent(base, { type: "tool_call", id: "t", name: "n", label: "l" });
    m = applyEvent(m, { type: "tool_call", id: "t", name: "n", label: "l" });
    expect(m[1].tools).toHaveLength(1);
  });

  it("adds a pending confirm card", () => {
    const event: AssistantEvent = { type: "confirm", id: "c1", title: "Max volume 100 → 80", lines: ["Now 100", "New 80"], token: "tok", expiresAt: 123 };
    const m = applyEvent([user("v"), bot("Sure.")], event);
    expect(m[1].confirms).toEqual([{ id: "c1", title: "Max volume 100 → 80", lines: ["Now 100", "New 80"], token: "tok", expiresAt: 123, state: "pending" }]);
  });

  it("flags a sign-in request", () => {
    const m = applyEvent([user("v"), bot()], { type: "signin", reason: "not signed in" });
    expect(m[1].signin).toBe(true);
  });

  it("leaves events that carry no message content alone", () => {
    const base = [user("v"), bot("x")];
    const events: AssistantEvent[] = [
      { type: "meta", model: "m" },
      { type: "navigate", path: "/commands" },
      { type: "done", finishReason: "end", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 } },
      { type: "error", code: "upstream", message: "x" },
    ];
    for (const e of events) expect(applyEvent(base, e)).toBe(base);
  });

  it("does nothing when the last message is not an assistant message", () => {
    const base = [user("v")];
    expect(applyEvent(base, { type: "text", delta: "x" })).toBe(base);
    expect(applyEvent([], { type: "text", delta: "x" })).toEqual([]);
  });
});

describe("settleRunning", () => {
  it("turns running chips into errors and leaves the rest", () => {
    const m = [user("x"), bot("t", { tools: [{ id: "1", name: "n", label: "l", state: "running" }, { id: "2", name: "n", label: "l", state: "ok" }] })];
    const out = settleRunning(m);
    expect(out[1].tools?.map((t) => t.state)).toEqual(["error", "ok"]);
    expect(settleRunning(out)).toBe(out);
  });
});

describe("dropBlankTail", () => {
  it("removes an empty trailing assistant message only", () => {
    expect(dropBlankTail([user("a"), bot("")])).toEqual([user("a")]);
    expect(dropBlankTail([user("a"), bot("  ")])).toEqual([user("a")]);
    const withText = [user("a"), bot("x")];
    expect(dropBlankTail(withText)).toBe(withText);
    const withCard = [user("a"), bot("", { confirms: [card()] })];
    expect(dropBlankTail(withCard)).toBe(withCard);
    const withTool = [user("a"), bot("", { tools: [{ id: "1", name: "n", label: "l", state: "ok" }] })];
    expect(dropBlankTail(withTool)).toBe(withTool);
    const signin = [user("a"), bot("", { signin: true })];
    expect(dropBlankTail(signin)).toBe(signin);
  });
});

describe("prepareRetry", () => {
  it("keeps everything up to the last user message", () => {
    expect(prepareRetry([user("a"), bot("x"), user("b"), bot("partial")])).toEqual([user("a"), bot("x"), user("b")]);
    expect(prepareRetry([user("a")])).toEqual([user("a")]);
  });

  it("has nothing to retry without a user message", () => {
    expect(prepareRetry([])).toBeNull();
    expect(prepareRetry([bot("x")])).toBeNull();
  });
});

describe("retryAnswer and alreadyRanNote", () => {
  const cut = bot("half an ans", {
    notes: ["[confirmed: Clear]"],
    tools: [
      { id: "t1", name: "player", label: "Skipping", state: "ok" },
      { id: "t2", name: "player", label: "Volume", state: "error" },
    ],
    confirms: [card({ id: "c1", title: "Clear", state: "done" }), card({ id: "c2", title: "Delete", state: "expired" })],
  });

  it("starts over from what already happened, without the cut text", () => {
    const next = retryAnswer(cut, "q:a", 5);
    expect(next).toMatchObject({ id: "q:a", text: "", at: 5, notes: ["[confirmed: Clear]"] });
    expect(next.tools?.map((t) => t.id)).toEqual(["t1"]);
    expect(next.confirms?.map((c) => c.id)).toEqual(["c1"]);
    expect(retryAnswer(undefined, "q:a", 5)).toEqual({ id: "q:a", role: "assistant", text: "", at: 5 });
  });

  it("tells the model what not to run again, and nothing when nothing ran", () => {
    expect(alreadyRanNote(retryAnswer(cut, "q:a", 5))).toMatch(/after these ran: Skipping; Clear\. Do not run/);
    expect(alreadyRanNote(retryAnswer(bot("x"), "q:a", 5))).toBe("");
  });
});

describe("cards", () => {
  const base = [user("v"), bot("ok", { confirms: [card(), card({ id: "c2" })] })];

  it("finds a card by message and card id", () => {
    expect(findCard(base, "a1", "c2")?.id).toBe("c2");
    expect(findCard(base, "a1", "zz")).toBeNull();
    expect(findCard(base, "zz", "c1")).toBeNull();
  });

  it("patches one card and leaves the rest", () => {
    const out = patchCard(base, "a1", "c1", { state: "done", outcome: "ok" });
    expect(out[1].confirms?.[0]).toMatchObject({ state: "done", outcome: "ok", token: "tok" });
    expect(out[1].confirms?.[1].state).toBe("pending");
    expect(base[1].confirms?.[0].state).toBe("pending");
    expect(patchCard(base, "a1", "nope", { state: "done" })).toBe(base);
  });

  it("appends a note to a message, skipping empty ones", () => {
    const once = addNote(base, "a1", "[cancelled: X]");
    const twice = addNote(once, "a1", "[confirmed: Y — ok]");
    expect(twice[1].notes).toEqual(["[cancelled: X]", "[confirmed: Y — ok]"]);
    expect(addNote(base, "a1", "")).toBe(base);
    expect(addNote(base, "zz", "[x]")).toBe(base);
  });
});

describe("confirmOutcome", () => {
  it("maps the server answer to a card state", () => {
    expect(confirmOutcome(200, { ok: true, message: "Max volume is now 80." }, COPY)).toEqual({ state: "done", outcome: "Max volume is now 80." });
    expect(confirmOutcome(403, { ok: false, error: "not_allowed", message: "You need Manage Server." }, COPY)).toEqual({ state: "failed", outcome: "You need Manage Server." });
    expect(confirmOutcome(400, { ok: false, error: "expired", message: "This confirmation expired. Ask again." }, COPY)).toEqual({ state: "expired", outcome: "This confirmation expired. Ask again." });
  });

  it("shows a card used before (409) as already handled, not done (final review I)", () => {
    // Another tab or a double click used it: this press ran nothing, and the first outcome is unknown here.
    expect(confirmOutcome(409, { ok: false, error: "already_confirmed", message: "Already confirmed." }, COPY)).toEqual({ state: "handled" });
    expect(confirmOutcome(409, null, COPY)).toEqual({ state: "handled" });
  });

  it("shows a command the bot never picked up as not done (final review A)", () => {
    const message = "Bypass did not answer; the command is waiting and may not run.";
    expect(confirmOutcome(400, { ok: false, error: "bot_offline", message }, COPY)).toEqual({ state: "failed", outcome: message });
  });

  it("falls back to fixed copy when the answer is not the expected shape", () => {
    expect(confirmOutcome(502, null, COPY).state).toBe("failed");
    expect(confirmOutcome(502, "<html>", COPY).state).toBe("failed");
    expect(confirmOutcome(200, {}, COPY).state).toBe("failed");
    expect(confirmOutcome(200, { ok: true }, COPY).state).toBe("done");
    expect((confirmOutcome(500, null, COPY).outcome ?? "").length).toBeGreaterThan(5);
  });

  it("bounds a long server message", () => {
    expect((confirmOutcome(400, { ok: false, error: "x", message: "m".repeat(5000) }, COPY).outcome ?? "").length).toBeLessThanOrEqual(300);
  });
});

describe("httpFailure", () => {
  it("reads the code and the retry delay from the JSON body", () => {
    expect(httpFailure(429, { error: "rate_limited", message: "m", retryAfterSec: 42 }, null)).toEqual({ code: "rate_limited", retryAfterSec: 42 });
    expect(httpFailure(503, { error: "budget_exhausted", message: "m" }, null)).toEqual({ code: "budget_exhausted" });
    expect(httpFailure(503, { error: "disabled" }, null)).toEqual({ code: "disabled" });
    expect(httpFailure(503, { error: "busy" }, null)).toEqual({ code: "busy" });
    expect(httpFailure(400, { error: "invalid", message: "m" }, null)).toEqual({ code: "invalid" });
  });

  it("uses the Retry-After header when the body has no delay", () => {
    expect(httpFailure(429, { error: "rate_limited" }, "17")).toEqual({ code: "rate_limited", retryAfterSec: 17 });
    expect(httpFailure(429, { error: "rate_limited" }, "soon")).toEqual({ code: "rate_limited" });
  });

  it("maps codes the client does not know, and non-JSON failures, by status", () => {
    expect(httpFailure(403, { error: "forbidden", message: "Cross-origin request rejected" }, null).code).toBe("unavailable");
    expect(httpFailure(429, null, null).code).toBe("rate_limited");
    expect(httpFailure(503, null, null).code).toBe("unavailable");
    expect(httpFailure(400, null, null).code).toBe("invalid");
    expect(httpFailure(502, "<html>", null).code).toBe("upstream");
    expect(httpFailure(500, { error: 7 }, null).code).toBe("upstream");
  });

  it("ignores a junk delay", () => {
    expect(httpFailure(429, { error: "rate_limited", retryAfterSec: -3 }, null)).toEqual({ code: "rate_limited" });
    expect(httpFailure(429, { error: "rate_limited", retryAfterSec: "9" }, null)).toEqual({ code: "rate_limited" });
  });
});

describe("newId", () => {
  it("is unique and non-empty", () => {
    const ids = new Set(Array.from({ length: 50 }, newId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.length).toBeGreaterThan(5);
  });
});

describe("contextPath", () => {
  it("keeps a plain path and drops the query and hash", () => {
    expect(contextPath("/commands/play")).toBe("/commands/play");
    expect(contextPath("/servers/123?tab=queue#top")).toBe("/servers/123");
    expect(contextPath("/")).toBe("/");
  });

  it("falls back to the home page for a path the server would refuse", () => {
    expect(contextPath("")).toBe("/");
    expect(contextPath("commands")).toBe("/");
    expect(contextPath("/caf\u00e9")).toBe("/");
    expect(contextPath("//evil.com")).toBe("/");
    expect(contextPath(`/${"a".repeat(300)}`)).toBe("/");
  });
});

describe("a whole stream, as the server writes it", () => {
  it("folds frames split at awkward places into the message list", () => {
    const events: AssistantEvent[] = [
      { type: "meta", model: "m" },
      { type: "text", delta: "Skipping" },
      { type: "tool_call", id: "t1", name: "player", label: "Skipping the song" },
      { type: "tool_result", id: "t1", ok: true, summary: "Skipped." },
      { type: "confirm", id: "c1", title: "Max volume 100 → 80", lines: ["Now 100"], token: "tok", expiresAt: 5 },
      { type: "text", delta: " — done 🎵" },
      { type: "done", finishReason: "end", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 } },
    ];
    const wire = `: open\n\n${events.map(encodeEvent).join(`: ping\n\n`)}`;
    let messages: UiMessage[] = [user("skip"), bot("")];
    const seen: string[] = [];
    const feed = createSseParser((e) => {
      seen.push(e.type);
      messages = applyEvent(messages, e);
    });
    for (let i = 0; i < wire.length; i += 7) feed(wire.slice(i, i + 7));

    expect(seen).toEqual(events.map((e) => e.type));
    expect(messages[1].text).toBe("Skipping — done 🎵");
    expect(messages[1].tools?.[0]).toMatchObject({ state: "ok", summary: "Skipped." });
    expect(messages[1].confirms?.[0]).toMatchObject({ id: "c1", state: "pending", token: "tok" });
  });
});
