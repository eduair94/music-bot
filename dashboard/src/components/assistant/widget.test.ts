import { describe, expect, it } from "vitest";
import { createEventTracker, formatCountdown, isBubbleHidden, parseStatus, signInHref } from "./widget";

describe("isBubbleHidden", () => {
  it("hides on the full-page chat, the owner consoles and login", () => {
    for (const path of ["/assistant", "/admin", "/admin/logs", "/insights", "/insights/login", "/login", "/login?error=x"]) {
      expect(isBubbleHidden(path)).toBe(true);
    }
  });

  it("shows everywhere else, including look-alike paths", () => {
    for (const path of ["/", "/commands", "/servers/123", "/privacy", "/assistants", "/administrator", "/login-help"]) {
      expect(isBubbleHidden(path)).toBe(false);
    }
  });
});

describe("parseStatus", () => {
  it("reads the route's body", () => {
    expect(parseStatus({ enabled: true, signedIn: false, model: "claude-haiku-5-5" })).toEqual({ enabled: true, signedIn: false });
  });

  it("assumes nothing from anything else", () => {
    for (const body of [null, "ok", [], {}, { enabled: "true", signedIn: true }, { enabled: true }]) {
      expect(parseStatus(body)).toBeNull();
    }
  });

  it("takes the account's code only for someone signed in, and only when it looks like one", () => {
    expect(parseStatus({ enabled: true, signedIn: true, account: "0123456789abcdef" })).toEqual({ enabled: true, signedIn: true, account: "0123456789abcdef" });
    expect(parseStatus({ enabled: true, signedIn: false, account: "0123456789abcdef" })).toEqual({ enabled: true, signedIn: false });
    expect(parseStatus({ enabled: true, signedIn: true, account: "../x" })).toEqual({ enabled: true, signedIn: true });
  });
});

describe("signInHref", () => {
  it("returns to the current page", () => {
    expect(signInHref("/servers/123/permissions")).toBe("/login?callbackUrl=%2Fservers%2F123%2Fpermissions");
  });

  it("drops the query and falls back to / for paths the server would refuse", () => {
    expect(signInHref("/premium?ref=x#top")).toBe("/login?callbackUrl=%2Fpremium");
    expect(signInHref("//evil.example")).toBe("/login?callbackUrl=%2F");
  });
});

describe("formatCountdown", () => {
  it("shows minutes and padded seconds, rounding up", () => {
    expect(formatCountdown(300_000)).toBe("5:00");
    expect(formatCountdown(245_001)).toBe("4:06");
    expect(formatCountdown(9_000)).toBe("0:09");
  });

  it("never goes below zero", () => {
    expect(formatCountdown(-5_000)).toBe("0:00");
    expect(formatCountdown(Number.NaN)).toBe("0:00");
  });
});

describe("createEventTracker", () => {
  it("names the tool of a result from its call", () => {
    const track = createEventTracker();
    expect(track({ type: "tool_call", id: "t1", name: "player", label: "Controlling the player" })).toBeNull();
    expect(track({ type: "tool_result", id: "t1", ok: true, summary: "Skipped." })).toEqual({
      event: "assistant_action",
      params: { tool: "player", ok: true },
    });
  });

  it("still reports a result whose call it never saw", () => {
    const track = createEventTracker();
    expect(track({ type: "tool_result", id: "x", ok: false, summary: "Not allowed: DJ only" })).toEqual({
      event: "assistant_action",
      params: { tool: "unknown", ok: false },
    });
  });

  it("reports navigation by path, without query or hash", () => {
    const track = createEventTracker();
    expect(track({ type: "navigate", path: "/commands?tab=music#play" })).toEqual({
      event: "assistant_navigate",
      params: { path: "/commands" },
    });
  });

  it("never turns text into an event", () => {
    const track = createEventTracker();
    expect(track({ type: "text", delta: "my secret question" })).toBeNull();
    expect(track({ type: "signin", reason: "player" })).toBeNull();
    expect(track({ type: "confirm", id: "c", title: "Delete", lines: [], token: "t", expiresAt: 1 })).toBeNull();
  });
});
