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

describe("summarize: lost voice channel", () => {
  it("says why the bot left its voice channel", () => {
    expect(summarize({ kind: "guild", ts, event: "voice_lost", reason: "member" } as any)).toMatchObject({
      kind: "guild:voice_lost",
      summary: "Lost its voice channel: a member disconnected it"
    });
    expect(summarize({ kind: "guild", ts, event: "voice_lost", reason: "connectionLost" } as any).summary).toBe(
      "Lost its voice channel: the voice connection failed"
    );
    expect(summarize({ kind: "guild", ts, event: "voice_lost" } as any).summary).toBe("Lost its voice channel: ?");
    expect(summarize({ kind: "guild", ts, event: "voice_slow", stuck: "connecting:2", rejoins: 1, readyMs: 16_400 } as any).summary).toBe(
      "Slow voice connection (stuck connecting:2, 1 rejoin): ready after 16 s"
    );
    expect(summarize({ kind: "guild", ts, event: "voice_slow", stuck: "connecting:2", resends: 1, rejoins: 0, readyMs: 2_100 } as any).summary).toBe(
      "Slow voice connection (stuck connecting:2, 1 resent, 0 rejoins): ready after 2 s"
    );
    expect(summarize({ kind: "guild", ts, event: "voice_slow", stuck: "signalling", rejoins: 2 } as any).summary).toBe(
      "Slow voice connection (stuck signalling, 2 rejoins): never ready"
    );
  });
});

describe("summarize: stopped songs", () => {
  const stop = (reason?: string) =>
    summarize({ kind: "track", ts, event: "stop", title: "Song", source: "youtube", playedMs: 95_000, reason } as any).summary;

  it("says why the session went away when it was not someone stopping it", () => {
    expect(stop("disconnect")).toBe("Song · youtube — stopped after 1:35 (disconnect)");
    expect(stop("restart")).toBe("Song · youtube — stopped after 1:35 (restart)");
  });

  it("does not say \"stopped\" twice for a plain stop", () => {
    expect(stop("stopped")).toBe("Song · youtube — stopped after 1:35");
    expect(stop()).toBe("Song · youtube — stopped after 1:35");
  });
});

describe("summarize: skipped songs", () => {
  it("says how long the song played before the skip", () => {
    const row = summarize({ kind: "track", ts, event: "skip", title: "Song", source: "youtube", playedMs: 35_000, reason: "MANUAL" } as any);
    expect(row).toMatchObject({ kind: "track:skip", ok: true, summary: "Song · youtube — skipped after 0:35" });
  });

  it("adds nothing when the time is not known (older events, a song that never started)", () => {
    expect(summarize({ kind: "track", ts, event: "skip", title: "Song", source: "youtube", reason: "MANUAL" } as any).summary).toBe(
      "Song · youtube"
    );
    expect(summarize({ kind: "track", ts, event: "skip", title: "Song", source: "youtube", playedMs: null } as any).summary).toBe(
      "Song · youtube"
    );
  });
});

describe("summarize: songs that failed", () => {
  it("says how far into the song the failure came", () => {
    const row = summarize({ kind: "track", ts, event: "error", title: "Song", source: "youtube", error: "HTTP Error 403: Forbidden", playedMs: 95_000 } as any);
    expect(row).toMatchObject({ kind: "track:error", ok: false, summary: "Song · youtube — HTTP Error 403: Forbidden (after 1:35)" });
  });

  it("adds nothing for a song that never started", () => {
    expect(summarize({ kind: "track", ts, event: "error", title: "Song", source: "youtube", error: "Video unavailable" } as any).summary).toBe(
      "Song · youtube — Video unavailable"
    );
  });
});

describe("summarize: commands the bot turned down", () => {
  it("says the command was refused, and why", () => {
    const row = summarize({ kind: "command", ts, command: "play", ok: true, refused: "notInVoice" } as any);
    expect(row).toMatchObject({ kind: "command", ok: true, summary: "/play — refused (notInVoice)" });
    expect(summarize({ kind: "command", ts, command: "247", ok: true, refused: "premium:stay_24_7" } as any).summary).toBe(
      "/247 — refused (premium:stay_24_7)"
    );
  });

  it("keeps the error for a command that failed", () => {
    expect(summarize({ kind: "command", ts, command: "radio", subcommand: "start", ok: false, error: "boom" } as any).summary).toBe(
      "/radio start — boom"
    );
    expect(summarize({ kind: "command", ts, command: "play", ok: false, refused: "error" } as any).summary).toBe("/play — failed");
  });
});

describe("summarize: game starts", () => {
  it("shows a guess-the-song start as a game row, not an error", () => {
    const row = summarize({ kind: "game", ts, game: "guess", event: "start", source: "panel", rounds: 5, genre: "top" } as any);
    expect(row).toMatchObject({ kind: "game:start", ok: true, summary: "Guess the song started from the player panel · 5 rounds of top" });
  });

  it("names where the game was started in the words people pressed or typed", () => {
    const from = (source?: string) =>
      summarize({ kind: "game", ts, game: "guess", event: "start", source, rounds: 7, genre: "80s" } as any).summary;
    expect(from("command")).toBe("Guess the song started from /guess start · 7 rounds of 80s");
    expect(from("again")).toBe("Guess the song started from Play again · 7 rounds of 80s");
    expect(from("stop")).toBe("Guess the song started from Stop the music and start the game · 7 rounds of 80s");
  });

  it("keeps a source it does not know as it is recorded", () => {
    const from = (source?: string) =>
      summarize({ kind: "game", ts, game: "guess", event: "start", source, rounds: 7, genre: "80s" } as any).summary;
    expect(from("later")).toBe("Guess the song started from later · 7 rounds of 80s");
    expect(from(undefined)).toBe("Guess the song started from ? · 7 rounds of 80s");
  });
});

describe("summarize: one-tap feedback", () => {
  it("says where the question was asked", () => {
    expect(summarize({ kind: "feedback", ts, event: "asked", source: "session" } as any)).toMatchObject({
      kind: "feedback:asked",
      summary: "Feedback asked on the ended player"
    });
    expect(summarize({ kind: "feedback", ts, event: "asked", source: "checkin" } as any).summary).toBe("Feedback asked on the day-3 check-in");
  });

  it("shows the answer: thumbs, the reason behind a thumbs down, or a suggestion", () => {
    expect(summarize({ kind: "feedback", ts, event: "answered", source: "session", rating: "up" } as any).summary).toBe(
      "Feedback 👍 on the ended player"
    );
    expect(summarize({ kind: "feedback", ts, event: "answered", source: "session", rating: "down", reason: "sound" } as any).summary).toBe(
      "Feedback 👎 (sound) on the ended player"
    );
    expect(summarize({ kind: "feedback", ts, event: "answered", source: "checkin", reason: "suggestion" } as any).summary).toBe(
      "Suggestion on the day-3 check-in"
    );
  });
});

describe("summarize: the Pass", () => {
  it("says where a Pass was opened from", () => {
    expect(summarize({ kind: "pass", ts, event: "open", source: "panel" } as any)).toMatchObject({
      kind: "pass:open",
      summary: "Pass opened from the player card"
    });
    expect(summarize({ kind: "pass", ts, event: "open" } as any).summary).toBe("Pass opened from an older button");
  });

  it("says what was done with it", () => {
    expect(summarize({ kind: "pass", ts, event: "tab", source: "badges" } as any).summary).toBe("Pass tab looked at: badges");
    expect(summarize({ kind: "pass", ts, event: "skin", source: "usual" } as any).summary).toBe("Card skin put on: usual");
    expect(summarize({ kind: "pass", ts, event: "show" } as any).summary).toBe("Badges shown to the channel");
    expect(summarize({ kind: "pass", ts, event: "posted" } as any).summary).toBe("Badge post sent");
  });
});

describe("summarize: games", () => {
  it("names the weekly Top 50 post as a game source", () => {
    expect(summarize({ kind: "game", ts, source: "weekly", rounds: 10, genre: "top" } as any).summary).toBe(
      "Guess the song started from the weekly Top 50 post · 10 rounds of top"
    );
  });
});
