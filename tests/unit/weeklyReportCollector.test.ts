import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";
import { errorEvent } from "../../services/telemetry/events";

// Only for reading the bot's JOIN_WAIT_MS: with the real fleet, settings and
// premium modules, loading the play flow took over a minute.
vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn() }));
vi.mock("../../services/guildSettings", () => ({ GuildSettingsService: { getInstance: () => ({}) } }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn() }));

// The collector is a plain script the runner pipes into the prod container;
// required here, it only hands over its pure parts.
const { returningServers, refusedCommands, gameStarts, feedbackAnswers, joinWaits, JOIN_WAIT_MS, silentPlays, SILENT_PLAY_MS, songFetches, songCuts, topErrors } = createRequire(import.meta.url)("../../scripts/weekly-report/collect-bot.js") as {
  topErrors: (events: ReturnType<typeof errorEvent>[]) => Promise<{ _id: string; n: number; last: Date }[]>;
  returningServers: (
    rows: { _id: string; plays: { t: Date | string; a?: boolean }[] }[],
    start: Date,
    prevStart: Date
  ) => { visitedThisWeek: number; visitedLastWeek: number; both: number; firstSeen: number; cameBack: number; visits: Record<string, number> };
  refusedCommands: (
    rows: { _id: { command?: string | null; refused: string }; n: number; guilds: string[] }[]
  ) => { command: string; refused: string; n: number; servers: number }[];
  gameStarts: (
    rows: { _id: string | null; n: number; guilds: string[] }[]
  ) => { total: number; servers: number; bySource: Record<string, number> };
  feedbackAnswers: (
    rows: { _id: { source?: string; event: string; rating?: string; reason?: string }; n: number }[]
  ) => Record<string, { asked: number; answered: number; up: number; down: number; suggestions: number; reasons: Record<string, number>; answerRate: number | null }>;
  joinWaits: (
    events: { ok: boolean; refused?: string; waitedMs: number; guildId: string }[]
  ) => { played: number; joinedNotPlayed: number; timedOut: number; askedAgain: number; servers: number; avgJoinS: number | null };
  JOIN_WAIT_MS: number;
  silentPlays: (
    commands: { ts: Date | string; guildId: string; userId?: string; durationMs?: number; command: string; subcommand?: string; ok?: boolean; refused?: string }[],
    tracks: { ts: Date | string; guildId: string; event: string }[]
  ) => { accepted: number; silent: number; servers: number; byCommand: Record<string, number>; examples: { ts: string; command: string; server: string }[] };
  SILENT_PLAY_MS: number;
  songCuts: (ends: { guildId: string; cutMs: number }[]) => { songs: number; cut: number; servers: number; p50s: number | null; p90s: number | null };
  songFetches: (starts: { fetchMs: number; fetchedBy: string; fetchWhy?: string }[]) => {
    songs: number;
    by: Record<string, { n: number; p50s: number; p90s: number }>;
    why: Record<string, number>;
  };
};

// The report of Monday 2026-12-07: this week is 11-30..12-06, the one before 11-23..11-29.
const start = new Date("2026-11-30T00:00:00Z");
const prevStart = new Date("2026-11-23T00:00:00Z");

/** Songs someone asked for, at these UTC times. */
const asked = (...times: string[]) => times.map((t) => ({ t: new Date(t + ":00Z"), a: false }));
/** Songs autoplay queued. */
const autoplay = (...times: string[]) => times.map((t) => ({ t: new Date(t + ":00Z"), a: true }));
/** A song every `hours` from `from` up to `to`, asked for or queued by autoplay. */
function everyHours(hours: number, from: string, to: string, byAutoplay: boolean): { t: Date; a: boolean }[] {
  const plays = [];
  for (let at = Date.parse(from + ":00Z"); at < Date.parse(to + ":00Z"); at += hours * 3_600_000) {
    plays.push({ t: new Date(at), a: byAutoplay });
  }
  return plays;
}
const NOBODY = { visitedThisWeek: 0, visitedLastWeek: 0, both: 0, firstSeen: 0, cameBack: 0, visits: { "1": 0, "2": 0, "3+": 0 } };

describe("bot errors in the weekly report", () => {
  it("groups the same error on different videos and keeps the latest time", async () => {
    const check = (video: string, now: Date) =>
      errorEvent({ scope: "player", error: `ERROR: [youtube] ${video}: Sign in to confirm you’re not a bot`, now });
    const expired = errorEvent({ scope: "command", error: new Error("Unknown interaction"), now: start });

    expect(await topErrors([check("one", start), expired, check("two", prevStart)])).toEqual([
      { _id: "YouTube bot check", n: 2, last: start },
      { _id: "Unknown interaction", n: 1, last: start },
    ]);
  });

  it("keeps unrecognized messages and stacks inside the container", async () => {
    const event = errorEvent({ scope: "player", error: new Error("Failed to play a private request"), now: start });
    expect(await topErrors([event])).toEqual([{ _id: "Other player error", n: 1, last: start }]);
    expect(await topErrors([])).toEqual([]);
  });
});

describe("how songs were fetched, in the weekly report", () => {
  it("gives the wait of each way, and why the normal one failed", () => {
    const fast = [1_500, 1_900, 2_300].map((fetchMs) => ({ fetchMs, fetchedBy: "fast" }));
    const report = songFetches([...fast, { fetchMs: 14_820, fetchedBy: "remote", fetchWhy: "botCheck" }]);
    expect(report).toEqual({
      songs: 4,
      by: { fast: { n: 3, p50s: 1.9, p90s: 1.9 }, remote: { n: 1, p50s: 14.8, p90s: 14.8 } },
      why: { botCheck: 1 }
    });
  });

  it("has nothing to say of a week without songs", () => {
    expect(songFetches([])).toEqual({ songs: 0, by: {}, why: {} });
  });

  it("counts the songs that lost 5 s of sound or more", () => {
    const clean = Array.from({ length: 8 }, () => ({ guildId: "a", cutMs: 120 }));
    expect(songCuts([...clean, { guildId: "b", cutMs: 5000 }, { guildId: "b", cutMs: 31_000 }])).toEqual({ songs: 10, cut: 2, servers: 1, p50s: 0.1, p90s: 5 });
    expect(songCuts([])).toEqual({ songs: 0, cut: 0, servers: 0, p50s: null, p90s: null });
  });
});

describe("servers that came back, in the weekly report", () => {
  it("tells a server that came back from one seen for the first time", () => {
    const report = returningServers(
      [
        { _id: "came-back", plays: asked("2026-11-25T21:00", "2026-12-01T21:00", "2026-12-04T22:00") },
        { _id: "new", plays: asked("2026-12-03T20:00", "2026-12-03T20:04") },
        { _id: "gone", plays: asked("2026-11-24T20:00", "2026-11-27T20:00") },
        { _id: "back-after-weeks", plays: asked("2026-11-12T20:00", "2026-12-02T20:00", "2026-12-05T20:00", "2026-12-06T20:00") }
      ],
      start,
      prevStart
    );

    expect(report).toEqual({
      visitedThisWeek: 3,
      visitedLastWeek: 2,
      both: 1,
      firstSeen: 1,
      cameBack: 2,
      visits: { "1": 1, "2": 1, "3+": 1 }
    });
  });

  // 20:30 to 21:30 in Montevideo is 23:30 to 00:30 UTC: two calendar days, one evening.
  it("counts an evening that crosses midnight UTC as one visit", () => {
    const report = returningServers([{ _id: "evening", plays: asked("2026-12-02T23:30", "2026-12-02T23:50", "2026-12-03T00:20") }], start, prevStart);

    expect(report).toMatchObject({ visitedThisWeek: 1, firstSeen: 1, cameBack: 0, visits: { "1": 1, "2": 0, "3+": 0 } });
  });

  it("puts a visit in the week it started: one that runs into Monday is last week's", () => {
    const report = returningServers([{ _id: "sunday-night", plays: asked("2026-11-29T23:30", "2026-11-30T00:10", "2026-11-30T00:30") }], start, prevStart);

    expect(report).toEqual({ ...NOBODY, visitedLastWeek: 1 });
  });

  it("sees a new server come back within its first week", () => {
    const report = returningServers([{ _id: "keen", plays: asked("2026-12-01T20:00", "2026-12-04T20:00") }], start, prevStart);

    expect(report).toMatchObject({ visitedThisWeek: 1, both: 0, firstSeen: 1, cameBack: 1, visits: { "1": 0, "2": 1, "3+": 0 } });
  });

  it("starts a new visit after 8 hours without a song, not before", () => {
    const sameVisit = returningServers([{ _id: "a", plays: asked("2026-12-01T12:00", "2026-12-01T19:59") }], start, prevStart);
    const twoVisits = returningServers([{ _id: "b", plays: asked("2026-12-01T12:00", "2026-12-01T20:00") }], start, prevStart);

    expect(sameVisit.visits).toEqual({ "1": 1, "2": 0, "3+": 0 });
    expect(twoVisits.visits).toEqual({ "1": 0, "2": 1, "3+": 0 });
  });

  // Only a request says someone is there: what autoplay plays by itself neither is a visit nor keeps one going.
  it("counts what people asked for, not what autoplay played", () => {
    const report = returningServers(
      [
        // Asked for one song at 14:00, autoplay carried on, asked again at 23:30: someone came back to the bot.
        { _id: "back-at-night", plays: [...asked("2026-12-01T14:00"), ...autoplay("2026-12-01T17:00", "2026-12-01T20:30"), ...asked("2026-12-01T23:30")] },
        // Autoplay playing on its own two days later is nobody coming back.
        { _id: "left-running", plays: [...asked("2026-12-01T14:00"), ...autoplay("2026-12-03T14:00", "2026-12-03T14:05")] }
      ],
      start,
      prevStart
    );

    expect(report).toMatchObject({ visitedThisWeek: 2, cameBack: 1, visits: { "1": 1, "2": 1, "3+": 0 } });
  });

  it("sees two evenings under autoplay that never stops, the second a little earlier than the first", () => {
    const plays = [...everyHours(4, "2026-11-30T00:00", "2026-12-07T00:00", true), ...asked("2026-12-01T20:00", "2026-12-02T19:50")];

    expect(returningServers([{ _id: "evenings", plays }], start, prevStart)).toMatchObject({ visitedThisWeek: 1, cameBack: 1, visits: { "1": 0, "2": 1, "3+": 0 } });
  });

  it("puts Monday's requests in this week when autoplay ran on from Sunday's", () => {
    const plays = [...asked("2026-11-29T22:00"), ...everyHours(2, "2026-11-29T23:00", "2026-11-30T09:00", true), ...asked("2026-11-30T10:00", "2026-11-30T21:00")];

    expect(returningServers([{ _id: "overnight", plays }], start, prevStart)).toEqual({
      visitedThisWeek: 1,
      visitedLastWeek: 1,
      both: 1,
      firstSeen: 0,
      cameBack: 1,
      visits: { "1": 0, "2": 1, "3+": 0 }
    });
  });

  it("dates a visit by the first song someone asked for, not by autoplay before it", () => {
    // Autoplay alone since Sunday evening; the first request is Monday's.
    const plays = [...autoplay("2026-11-29T20:00", "2026-11-29T23:00", "2026-11-30T02:00"), ...asked("2026-11-30T03:30")];

    expect(returningServers([{ _id: "monday", plays }], start, prevStart)).toEqual({ ...NOBODY, visitedThisWeek: 1, firstSeen: 1, visits: { "1": 1, "2": 0, "3+": 0 } });
  });

  it("sees the days people asked for songs in a server where autoplay never stops", () => {
    const plays = [...everyHours(4, "2026-11-20T00:00", "2026-12-07T00:00", true), ...asked("2026-12-01T10:00", "2026-12-01T11:00", "2026-12-03T10:00", "2026-12-05T10:00")];

    expect(returningServers([{ _id: "radio", plays }], start, prevStart)).toEqual({
      ...NOBODY,
      visitedThisWeek: 1,
      firstSeen: 1,
      cameBack: 1,
      visits: { "1": 0, "2": 0, "3+": 1 }
    });
  });

  // Requests around the clock and a queue left looping look the same in the
  // history. Either way the server did not leave: it counts once a day, and
  // is not lost for having started before the week did.
  it("counts music that never stops as one visit a day", () => {
    const plays = everyHours(3, "2026-11-20T00:00", "2026-12-07T00:00", false);

    expect(returningServers([{ _id: "always-on", plays }], start, prevStart)).toEqual({
      visitedThisWeek: 1,
      visitedLastWeek: 1,
      both: 1,
      firstSeen: 0,
      cameBack: 1,
      visits: { "1": 0, "2": 0, "3+": 1 }
    });
  });

  it("starts the next visit of music that never stops 24 hours in, not before", () => {
    // `everyHours` stops before `to`: the last songs are 23 and 24 hours after the first.
    const aDay = everyHours(1, "2026-12-01T10:00", "2026-12-02T10:00", false);
    const aDayAndASong = everyHours(1, "2026-12-01T10:00", "2026-12-02T11:00", false);

    expect(returningServers([{ _id: "a", plays: aDay }], start, prevStart).visits).toEqual({ "1": 1, "2": 0, "3+": 0 });
    expect(returningServers([{ _id: "b", plays: aDayAndASong }], start, prevStart).visits).toEqual({ "1": 0, "2": 1, "3+": 0 });
  });

  it("does not start a visit a day for autoplay carrying on alone", () => {
    const plays = [...asked("2026-12-01T14:00"), ...everyHours(4, "2026-12-01T16:00", "2026-12-06T00:00", true)];

    expect(returningServers([{ _id: "left-on", plays }], start, prevStart)).toMatchObject({ visitedThisWeek: 1, cameBack: 0, visits: { "1": 1, "2": 0, "3+": 0 } });
  });

  it("reads the plays in whatever order they come", () => {
    const report = returningServers([{ _id: "shuffled", plays: asked("2026-12-04T20:00", "2026-11-25T20:00", "2026-12-01T20:00") }], start, prevStart);

    expect(report).toMatchObject({ visitedThisWeek: 1, visitedLastWeek: 1, both: 1, firstSeen: 0, cameBack: 1, visits: { "1": 0, "2": 1, "3+": 0 } });
  });

  it("is all zeros for a week nobody played", () => {
    expect(returningServers([], start, prevStart)).toEqual(NOBODY);
  });
});

describe("commands the bot refused, in the weekly report", () => {
  it("lists each command and reason with how often and in how many servers, the most frequent first", () => {
    const report = refusedCommands([
      { _id: { command: "247", refused: "premium:stay_24_7" }, n: 2, guilds: ["g1", "g2"] },
      { _id: { command: "play", refused: "notInVoice" }, n: 5, guilds: ["g1", "g3", "g1"] },
      { _id: { command: "play", refused: "noResults" }, n: 2, guilds: ["g4"] }
    ]);

    expect(report).toEqual([
      { command: "play", refused: "notInVoice", n: 5, servers: 2 },
      { command: "247", refused: "premium:stay_24_7", n: 2, servers: 2 },
      { command: "play", refused: "noResults", n: 2, servers: 1 }
    ]);
  });

  // A command typed in a direct message is logged under the server "dm".
  it("does not take direct messages for a server", () => {
    const report = refusedCommands([
      { _id: { command: "play", refused: "guildOnly" }, n: 3, guilds: ["dm", "dm", "dm"] },
      { _id: { command: "help", refused: "serverRule" }, n: 2, guilds: ["dm", "g1"] }
    ]);

    expect(report).toEqual([
      { command: "play", refused: "guildOnly", n: 3, servers: 0 },
      { command: "help", refused: "serverRule", n: 2, servers: 1 }
    ]);
  });

  it("keeps a refusal recorded without a command name", () => {
    expect(refusedCommands([{ _id: { command: null, refused: "serverRule" }, n: 1, guilds: ["g1"] }])).toEqual([
      { command: "unknown", refused: "serverRule", n: 1, servers: 1 }
    ]);
  });

  it("is empty for a week without refusals", () => {
    expect(refusedCommands([])).toEqual([]);
  });
});

describe("guess-the-song starts, in the weekly report", () => {
  it("counts starts by where they came from and the servers that played", () => {
    const report = gameStarts([
      { _id: "command", n: 4, guilds: ["g1", "g2"] },
      { _id: "again", n: 3, guilds: ["g1"] },
      { _id: "panel", n: 1, guilds: ["g3"] }
    ]);

    expect(report).toEqual({ total: 8, servers: 3, bySource: { command: 4, again: 3, panel: 1 } });
  });

  it("keeps a start recorded without a source", () => {
    expect(gameStarts([{ _id: null, n: 2, guilds: ["g1"] }])).toEqual({ total: 2, servers: 1, bySource: { unknown: 2 } });
  });

  it("is all zeros for a week without games", () => {
    expect(gameStarts([])).toEqual({ total: 0, servers: 0, bySource: {} });
  });
});

describe("music asked for from outside voice, in the weekly report", () => {
  /** `n` command events of requests that waited `waitedMs` for their member, as the collector reads them. */
  const waited = (n: number, waitedMs: number, guildId: string, ok = true, refused?: string) =>
    Array.from({ length: n }, () => ({ ok, waitedMs, guildId, ...(refused ? { refused } : {}) }));
  const report = (...groups: ReturnType<typeof waited>[]) => joinWaits(groups.flat());

  it("counts each way a wait ended, with how long joining took for the members who joined", () => {
    const week = report(
      waited(2, 20_000, "g1"),
      waited(1, 20_000, "g2"),
      waited(1, 40_000, "g2", true, "noResults"),
      waited(2, JOIN_WAIT_MS + 4, "g3", true, "notInVoice"),
      waited(1, 9_000, "g1", true, "askedAgain")
    );

    // Joining took (3 x 20 s + 1 x 40 s) / 4 = 25 s; the waits that ended without a join are not part of it.
    expect(week).toEqual({ played: 3, joinedNotPlayed: 1, timedOut: 2, askedAgain: 1, servers: 3, avgJoinS: 25 });
  });

  it("counts a member who joined and left before the song was found as joined, not as a wait that ran out", () => {
    // Both are refused "notInVoice"; only the length of the wait tells them apart.
    const week = report(waited(1, 30_000, "g1", true, "notInVoice"), waited(1, JOIN_WAIT_MS, "g2", true, "notInVoice"));

    expect(week).toMatchObject({ joinedNotPlayed: 1, timedOut: 1, avgJoinS: 30 });
  });

  it("counts a request that failed after the join as joined and not played", () => {
    expect(report(waited(1, 12_000, "g1", false, "error"))).toMatchObject({ played: 0, joinedNotPlayed: 1, avgJoinS: 12 });
  });

  it("has no joining time when nobody joined", () => {
    expect(report(waited(1, JOIN_WAIT_MS, "g1", true, "notInVoice"))).toEqual({
      played: 0,
      joinedNotPlayed: 0,
      timedOut: 1,
      askedAgain: 0,
      servers: 1,
      avgJoinS: null
    });
  });

  it("is all zeros before the bot that waits is deployed", () => {
    expect(joinWaits([])).toEqual({ played: 0, joinedNotPlayed: 0, timedOut: 0, askedAgain: 0, servers: 0, avgJoinS: null });
  });

  // Loading the bot's play flow takes a few seconds (discord.js, the player).
  it("waits as long as the bot does", { timeout: 30_000 }, async () => {
    const { JOIN_WAIT_MS: botWait } = await import("../../utils/playFlow");
    expect(JOIN_WAIT_MS).toBe(botWait);
  });
});

describe("accepted requests that never made a sound, in the weekly report", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 8, 17, 0) + min * 60_000);
  const cmd = (min: number, guildId: string, command = "play", extra: Record<string, unknown> = {}) => ({ ts: at(min), guildId, command, ok: true, ...extra });
  const track = (min: number, guildId: string, event: string) => ({ ts: at(min), guildId, event });

  // The 12-08 first session of a 59-member server: /play, two /ai playlist, nothing played for 16 minutes.
  it("counts a request after which its server heard nothing", () => {
    const week = silentPlays(
      [cmd(1, "g1"), cmd(5, "g1", "ai", { subcommand: "playlist" }), cmd(6, "g1", "ai", { subcommand: "playlist" }), cmd(17, "g1")],
      [track(17.05, "g1", "start")]
    );

    expect(week).toMatchObject({ accepted: 4, silent: 3, servers: 1, byCommand: { play: 1, "ai playlist": 2 } });
    expect(week.examples.map((e) => e.command)).toEqual(["play", "ai playlist", "ai playlist"]);
  });

  it("does not count a request whose song started, resumed or failed in time", () => {
    const limit = SILENT_PLAY_MS / 60_000;
    const week = silentPlays(
      [cmd(0, "g1"), cmd(0, "g2"), cmd(0, "g3"), cmd(0, "g4")],
      [track(limit - 0.1, "g1", "start"), track(0.5, "g2", "resume"), track(0.2, "g3", "error"), track(limit + 0.5, "g4", "start")]
    );

    // g4's song came too late: the member had already been left in silence.
    expect(week).toMatchObject({ accepted: 4, silent: 1, servers: 1 });
    expect(week.examples[0].server).toBe("g4");
  });

  it("counts a web-panel play that stayed silent, but not the hand-over of a /play", () => {
    const week = silentPlays(
      [cmd(0, "g1", "bus:play"), cmd(10, "g2"), cmd(10.1, "g2", "bus:play")],
      [track(20, "g2", "start")]
    );

    // g1 picked a song in the web player and heard nothing; g2's /play went to
    // another bot of the fleet (one request, counted once as play).
    expect(week).toMatchObject({ accepted: 2, silent: 2, byCommand: { "bus:play": 1, play: 1 } });
  });

  it("counts a fleet request once when the helper finishes before the slash command", () => {
    const week = silentPlays([
      cmd(1, "g1", "bus:play", { userId: "a", durationMs: 1743 }),
      cmd(1.005, "g1", "play", { userId: "a", durationMs: 3277 }),
    ], []);

    expect(week).toMatchObject({ accepted: 1, silent: 1, byCommand: { play: 1 } });
    expect(week.examples.map((e) => e.command)).toEqual(["play"]);
  });

  it("keeps separate web plays near another member's request or a refused command", () => {
    const week = silentPlays([
      cmd(1, "g1", "play", { userId: "a" }),
      cmd(1.005, "g1", "bus:play", { userId: "b" }),
      cmd(2, "g2", "play", { userId: "a", refused: "notInVoice" }),
      cmd(2.005, "g2", "bus:play", { userId: "a" }),
      cmd(3, "g3", "bus:play", { userId: "a" }),
      cmd(3.1, "g3", "play", { userId: "a", durationMs: 1000 }),
      cmd(4, "g4", "play", { userId: "a", durationMs: 1000 }),
      cmd(4.1, "g4", "bus:play", { userId: "a", durationMs: 1000 }),
    ], []);

    expect(week).toMatchObject({ accepted: 7, silent: 7, byCommand: { play: 3, "bus:play": 4 } });
  });

  it("does not count a song queued while another one plays", () => {
    const week = silentPlays([cmd(10, "g1"), cmd(30, "g2")], [track(8, "g1", "start"), track(5, "g2", "start"), track(20, "g2", "finish")]);

    // g1 is still playing; g2's song had ended, so its request should have started one.
    expect(week).toMatchObject({ accepted: 2, silent: 1, byCommand: { play: 1 } });
    expect(week.examples[0].server).toBe("g2");
  });

  it("leaves out refused, failed and other commands", () => {
    const week = silentPlays(
      [cmd(0, "g1", "play", { refused: "noResults" }), cmd(0, "g1", "play", { ok: false }), cmd(0, "g1", "skip"), cmd(0, "g1", "guess")],
      []
    );

    expect(week).toEqual({ accepted: 0, silent: 0, servers: 0, byCommand: {}, examples: [] });
  });
});

describe("feedbackAnswers", () => {
  it("counts asks, thumbs, reasons and suggestions per place", () => {
    const report = feedbackAnswers([
      { _id: { source: "session", event: "asked" }, n: 10 },
      { _id: { source: "session", event: "answered", rating: "up" }, n: 3 },
      { _id: { source: "session", event: "answered", rating: "down", reason: "sound" }, n: 1 },
      { _id: { source: "checkin", event: "asked" }, n: 2 },
      { _id: { source: "checkin", event: "answered", reason: "suggestion" }, n: 3 }
    ]);
    expect(report.session).toEqual({ asked: 10, answered: 4, up: 3, down: 1, suggestions: 0, reasons: { sound: 1 }, answerRate: 0.4 });
    expect(report.checkin).toEqual({ asked: 2, answered: 3, up: 0, down: 0, suggestions: 3, reasons: {}, answerRate: 1.5 });
  });

  it("has no rate without asks", () => {
    expect(feedbackAnswers([{ _id: { source: "session", event: "answered", rating: "up" }, n: 1 }]).session.answerRate).toBeNull();
    expect(feedbackAnswers([])).toEqual({});
  });
});
