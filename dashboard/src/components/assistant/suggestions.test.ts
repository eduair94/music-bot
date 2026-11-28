import { describe, expect, it } from "vitest";
import { isDashboardPath, suggestionsFor } from "./suggestions";

describe("suggestionsFor", () => {
  it("suggests by page", () => {
    expect(suggestionsFor("/", null)).toContain("How do I add Bypass?");
    expect(suggestionsFor("/servers/123456789012345678/player", true)).toContain("Skip this song");
    expect(suggestionsFor("/servers/123456789012345678", false)).toEqual(["Sign in with Discord"]);
  });

  it("gives the three landing questions on public pages", () => {
    const landing = ["How do I add Bypass?", "What does premium include?", "Show me the music commands"];
    for (const path of ["/", "/commands", "/commands/play", "/install", "/assistant", "/privacy"]) {
      expect(suggestionsFor(path, null), path).toEqual(landing);
      expect(suggestionsFor(path, false), path).toEqual(landing);
      expect(suggestionsFor(path, true), path).toEqual(landing);
    }
  });

  it("offers the player actions on a server page when signed in", () => {
    expect(suggestionsFor("/servers/123", true)).toEqual(["What's playing?", "Skip this song", "Volume 50", "Only DJs can skip"]);
  });

  it("asks a signed-out visitor on any dashboard page to sign in", () => {
    for (const path of ["/dashboard", "/servers", "/servers/1/settings", "/collections", "/premium", "/profile", "/my-bots", "/help"]) {
      expect(suggestionsFor(path, false), path).toEqual(["Sign in with Discord"]);
    }
  });

  it("falls back to the landing questions when sign-in state is unknown or the page is not a server page", () => {
    expect(suggestionsFor("/servers/123", null)).toContain("How do I add Bypass?");
    expect(suggestionsFor("/dashboard", true)).toContain("How do I add Bypass?");
    expect(suggestionsFor("/collections", null)).toContain("How do I add Bypass?");
  });

  it("returns a fresh array each time", () => {
    const a = suggestionsFor("/", null);
    a.push("mutated");
    expect(suggestionsFor("/", null)).not.toContain("mutated");
  });
});

describe("isDashboardPath", () => {
  it("matches the signed-in areas only", () => {
    for (const p of ["/dashboard", "/servers", "/servers/1", "/collections", "/premium", "/profile", "/my-bots", "/help"]) expect(isDashboardPath(p), p).toBe(true);
    for (const p of ["/", "/commands", "/serversX", "/install", "/premiumfoo", "/assistant", "/login"]) expect(isDashboardPath(p), p).toBe(false);
  });
});
