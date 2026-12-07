import { describe, expect, it } from "vitest";
import { summarize } from "./eventSummary";

const ts = new Date("2026-12-06T12:00:00Z");

describe("summarize", () => {
  it("labels tip events with their feature", () => {
    expect(summarize({ kind: "guild", ts, event: "tip_shown", feature: "lyrics" } as any)).toMatchObject({
      kind: "guild:tip_shown",
      summary: "Tip shown: lyrics"
    });
    expect(summarize({ kind: "guild", ts, event: "tip_followed", feature: "lyrics" } as any).summary).toBe("Tip followed: lyrics");
  });

  it("keeps the existing guild, command and stop labels", () => {
    expect(summarize({ kind: "guild", ts, event: "join", memberCount: 5 } as any).summary).toBe("Bot joined (5 members)");
    expect(summarize({ kind: "guild", ts, event: "setup_applied", preset: "friends" } as any).summary).toBe("Quick setup applied (friends)");
    expect(summarize({ kind: "command", ts, command: "play", ok: true } as any).summary).toBe("/play");
    expect(
      summarize({ kind: "track", ts, event: "stop", title: "Song", source: "youtube", playedMs: 95_000, reason: "emptyChannel" } as any).summary
    ).toBe("Song · youtube — stopped after 1:35 (emptyChannel)");
  });
});

describe("summarize: game starts", () => {
  it("shows a guess-the-song start as a game row, not an error", () => {
    const row = summarize({ kind: "game", ts, game: "guess", event: "start", source: "panel", rounds: 5, genre: "top" } as any);
    expect(row).toMatchObject({ kind: "game:start", ok: true, summary: "Guess the song started from panel · 5 rounds of top" });
  });
});
