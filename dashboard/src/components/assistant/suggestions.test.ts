import { describe, expect, it } from "vitest";
import { isDashboardPath, suggestionsFor } from "./suggestions";

describe("suggestionsFor", () => {
  it("suggests by page", () => {
    expect(suggestionsFor("/", null)).toContain("add");
    expect(suggestionsFor("/servers/123456789012345678/player", true)).toContain("skip");
    expect(suggestionsFor("/servers/123456789012345678", false)).toEqual(["signIn"]);
  });

  it("gives the three landing questions on public pages", () => {
    const landing = ["add", "premium", "commands"];
    for (const path of ["/", "/commands", "/commands/play", "/install", "/assistant", "/privacy"]) {
      expect(suggestionsFor(path, null), path).toEqual(landing);
      expect(suggestionsFor(path, false), path).toEqual(landing);
      expect(suggestionsFor(path, true), path).toEqual(landing);
    }
  });

  it("offers the player actions on a server page when signed in", () => {
    expect(suggestionsFor("/servers/123", true)).toEqual(["playing", "skip", "volume", "djs"]);
  });

  it("asks a signed-out visitor on any dashboard page to sign in", () => {
    for (const path of ["/dashboard", "/servers", "/servers/1/settings", "/collections", "/premium", "/profile", "/my-bots", "/help"]) {
      expect(suggestionsFor(path, false), path).toEqual(["signIn"]);
    }
  });

  it("falls back to the landing questions when sign-in state is unknown or the page is not a server page", () => {
    expect(suggestionsFor("/servers/123", null)).toContain("add");
    expect(suggestionsFor("/dashboard", true)).toContain("add");
    expect(suggestionsFor("/collections", null)).toContain("add");
  });

  it("returns a fresh array each time", () => {
    const a = suggestionsFor("/", null);
    a.push("volume");
    expect(suggestionsFor("/", null)).not.toContain("volume");
  });
});

describe("isDashboardPath", () => {
  it("matches the signed-in areas only", () => {
    for (const p of ["/dashboard", "/servers", "/servers/1", "/collections", "/premium", "/profile", "/my-bots", "/help"]) expect(isDashboardPath(p), p).toBe(true);
    for (const p of ["/", "/commands", "/serversX", "/install", "/premiumfoo", "/assistant", "/login"]) expect(isDashboardPath(p), p).toBe(false);
  });
});
