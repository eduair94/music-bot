import { describe, expect, it } from "vitest";
import { buildHeartbeat, cpuPercent, HeartbeatInput, memoryLine } from "../../services/telemetry/heartbeat";
import {
  commandEvent,
  errorEvent,
  guildEvent,
  MAX_STACK,
  noteRefusal,
  noteWait,
  playedMs,
  takeRefusal,
  takeRefusalQuery,
  takeWait,
  trackEvent,
  truncate
} from "../../services/telemetry/events";

const base: HeartbeatInput = {
  id: "1",
  username: "Bypass",
  avatar: null,
  startedAt: new Date("2026-09-14T00:00:00Z"),
  now: new Date("2026-09-14T01:00:00Z"),
  guildCount: 23,
  memberCount: 88000,
  wsPing: 42,
  wsStatus: 0,
  queues: { total: 3, playing: 2, paused: 1, voiceConnections: 3, listeners: 4 },
  memory: { rss: 100, heapUsed: 50, heapTotal: 80, external: 12, arrayBuffers: 9 },
  cpuPercent: 3.2,
  node: "v22.0.0",
  platform: "linux",
  pid: 7,
  versions: { bot: "2.9.0", discordJs: "14.25.1", discordPlayer: "7.2.0", ytDlp: "2026.09.01" },
  services: { mongo: true, patreon: false, debugPanel: true }
};

describe("buildHeartbeat", () => {
  it("computes uptime and copies fields", () => {
    const hb = buildHeartbeat(base);
    expect(hb.online).toBe(true);
    expect(hb.uptimeSec).toBe(3600);
    expect(hb.ts).toBe("2026-09-14T01:00:00.000Z");
    expect(hb.queues.playing).toBe(2);
    expect(hb.process).toMatchObject({ rss: 100, external: 12, arrayBuffers: 9, cpuPercent: 3.2 });
    expect(hb.lastError).toBeUndefined();
  });

  it("never reports negative uptime", () => {
    const hb = buildHeartbeat({ ...base, now: new Date("2026-09-13T00:00:00Z") });
    expect(hb.uptimeSec).toBe(0);
  });

  it("includes lastError when given", () => {
    const hb = buildHeartbeat({ ...base, lastError: { ts: "x", scope: "player", message: "boom" } });
    expect(hb.lastError?.message).toBe("boom");
  });
});

describe("memoryLine", () => {
  const MB = 1024 * 1024;
  const queues = { total: 3, playing: 2, paused: 1, voiceConnections: 3, listeners: 4 };

  it("tells the heap, the buffers and the rest of the process apart", () => {
    const line = memoryLine({ rss: 1300 * MB, heapUsed: 200 * MB, heapTotal: 250 * MB, external: 50 * MB, arrayBuffers: 40 * MB }, 5400, queues, 0.234);
    expect(line).toBe("[Memory] up=1.5h rss=1300 heap=200/250 external=50 arrayBuffers=40 native=1000 MB queues=3 playing=2 paused=1 loop=23%");
  });

  it("never reports less than nothing outside the heap", () => {
    expect(memoryLine({ rss: 10 * MB, heapUsed: 8 * MB, heapTotal: 12 * MB, external: 0, arrayBuffers: 0 }, 0, queues)).toContain("native=0 MB");
  });
});

describe("cpuPercent", () => {
  it("converts microsecond deltas to percent of one core", () => {
    const prev = { user: 0, system: 0 };
    const curr = { user: 100_000, system: 100_000 }; // 200 ms of CPU
    expect(cpuPercent(prev, curr, 1000)).toBe(20);
  });
  it("returns 0 for zero or negative elapsed", () => {
    expect(cpuPercent({ user: 0, system: 0 }, { user: 5, system: 5 }, 0)).toBe(0);
  });
});

describe("events", () => {
  it("shapes a successful command", () => {
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", subcommand: null, ok: true, durationMs: 12.6 });
    expect(ev).toMatchObject({ kind: "command", guildId: "g", userId: "u", command: "play", ok: true, durationMs: 13 });
    expect(ev.subcommand).toBeUndefined();
    expect(ev.error).toBeUndefined();
  });

  it("captures the error message of a failed command", () => {
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", ok: false, durationMs: 1, error: new Error("nope") });
    expect(ev.error).toBe("nope");
  });

  it("keeps why a handled command refused (e.g. /play with no voice channel)", () => {
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, refused: "notInVoice" });
    expect(ev).toMatchObject({ ok: true, refused: "notInVoice" });
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1 }).refused).toBeUndefined();
  });

  // 4 "no results" in 3 servers in a week (12-04..12-10) and nothing said what was asked for.
  it("keeps what was searched for when a search found nothing, and only then", () => {
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, refused: "noResults", query: "lofi beats" });
    expect(ev).toMatchObject({ refused: "noResults", query: "lofi beats" });
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, refused: "noResults", query: "x".repeat(300) }).query).toHaveLength(100);
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, query: "lofi beats" }).query).toBeUndefined();
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, refused: "notInVoice", query: "lofi" }).query).toBeUndefined();
  });

  it("keeps which voice permissions the bot lacked when it could not join", () => {
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, refused: "cantJoin", query: "Connect,Speak" });
    expect(ev).toMatchObject({ refused: "cantJoin", query: "Connect,Speak" });
  });

  it("hands a refused search's text to its command event once", () => {
    const interaction = {};
    noteRefusal(interaction, "noResults", "lofi beats");
    expect(takeRefusalQuery(interaction)).toBe("lofi beats");
    expect(takeRefusalQuery(interaction)).toBeUndefined();
    noteRefusal(interaction, "notInVoice");
    expect(takeRefusalQuery(interaction)).toBeUndefined();
  });

  it("hands a refusal noted on an interaction to its command event once", () => {
    const interaction = {};
    expect(takeRefusal(interaction)).toBeUndefined();
    noteRefusal(interaction, "noResults");
    expect(takeRefusal(interaction)).toBe("noResults");
    expect(takeRefusal(interaction)).toBeUndefined();
  });

  // /play typed from outside voice waits for the member to join a channel.
  it("keeps the time a command waited for its member out of how long it took", () => {
    // 43.6 s from the command to its answer, 41.2 s of them waiting for the member.
    const ev = commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 43_600, waitedMs: 41_200.4 });
    expect(ev).toMatchObject({ durationMs: 2_400, waitedMs: 41_200 });
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1 })).not.toHaveProperty("waitedMs");
    expect(commandEvent({ guildId: "g", userId: "u", command: "play", ok: true, durationMs: 1, waitedMs: 0 })).not.toHaveProperty("waitedMs");
  });

  it("adds up the waits noted on an interaction and hands them over once", () => {
    const interaction = {};
    expect(takeWait(interaction)).toBe(0);
    noteWait(interaction, 30_000);
    noteWait(interaction, 5_000);
    expect(takeWait(interaction)).toBe(35_000);
    expect(takeWait(interaction)).toBe(0);
  });

  it("shapes a track start", () => {
    const ev = trackEvent({
      guildId: "g",
      event: "start",
      title: "T",
      author: "A",
      url: "https://x",
      source: "youtube",
      trackDurationMs: 1000,
      requestedById: "u"
    });
    expect(ev).toMatchObject({ kind: "track", event: "start", source: "youtube", requestedById: "u" });
  });

  it("shapes a track stopped mid-song with how long it played", () => {
    const ev = trackEvent({
      guildId: "g",
      event: "stop",
      title: "T",
      author: "A",
      url: "https://x",
      source: "youtube",
      trackDurationMs: 1_224_000,
      reason: "emptyChannel",
      playedMs: 95_400.7
    });
    expect(ev).toMatchObject({ kind: "track", event: "stop", reason: "emptyChannel", playedMs: 95_401 });
    // Other events keep the documents they always had: no playedMs key.
    expect("playedMs" in trackEvent({ guildId: "g", event: "start", title: "T", author: "A", url: "", source: "youtube", trackDurationMs: 1 })).toBe(false);
  });

  it("measures play time from the track start, capped at the track length", () => {
    const start = new Date("2026-12-06T15:15:36Z");
    expect(playedMs(start.getTime(), new Date("2026-12-06T15:17:06Z"), 1_224_000)).toBe(90_000);
    expect(playedMs(start.getTime(), new Date("2026-12-06T16:00:00Z"), 1_224_000)).toBe(1_224_000);
    // Live streams (length 0) are not capped; a clock skew never goes negative.
    expect(playedMs(start.getTime(), new Date("2026-12-06T16:15:36Z"), 0)).toBe(3_600_000);
    expect(playedMs(start.getTime(), new Date("2026-12-06T15:15:00Z"), 1000)).toBe(0);
    expect(playedMs(undefined, new Date(), 1000)).toBe(0);
  });

  it("shapes a guild join", () => {
    expect(guildEvent({ guildId: "g", event: "join", name: "N", memberCount: 5 })).toMatchObject({ kind: "guild", event: "join" });
    // Join and leave carry no preset key at all (the stored documents stay as they were).
    expect(guildEvent({ guildId: "g", event: "join", name: "N", memberCount: 5 })).not.toHaveProperty("preset");
  });

  it("carries the preset on quick-setup events (spec §9)", () => {
    expect(guildEvent({ guildId: "g", event: "setup_applied", name: "N", memberCount: 5, preset: "friends" })).toMatchObject({
      kind: "guild",
      event: "setup_applied",
      preset: "friends"
    });
    expect(guildEvent({ guildId: "g", event: "setup_undone", name: "N", memberCount: 5, preset: "djs" })).toMatchObject({ preset: "djs" });
  });

  it("carries the feature on tip events", () => {
    expect(guildEvent({ guildId: "g", event: "tip_shown", name: "N", memberCount: 5, feature: "lyrics" })).toMatchObject({
      kind: "guild",
      event: "tip_shown",
      feature: "lyrics"
    });
    expect(guildEvent({ guildId: "g", event: "tip_followed", name: "N", memberCount: 5, feature: "radio" })).toMatchObject({ feature: "radio" });
    expect(guildEvent({ guildId: "g", event: "join", name: "N", memberCount: 5 })).not.toHaveProperty("feature");
  });

  it("carries when the tip was shown on tip_followed", () => {
    const shownAt = new Date("2026-12-01T10:00:00Z");
    expect(guildEvent({ guildId: "g", event: "tip_followed", name: "N", memberCount: 5, feature: "radio", shownAt })).toMatchObject({ shownAt });
    expect(guildEvent({ guildId: "g", event: "tip_shown", name: "N", memberCount: 5, feature: "radio" })).not.toHaveProperty("shownAt");
  });

  it("truncates stacks and falls back to a message", () => {
    const err = new Error("x");
    err.stack = "s".repeat(5000);
    const ev = errorEvent({ scope: "player", error: err, guildId: "g", track: "T" });
    expect(ev.stack!.length).toBe(MAX_STACK);
    expect(ev.message).toBe("x");
    expect(errorEvent({ scope: "process", error: undefined }).message).toBe("Unknown error");
    expect(errorEvent({ scope: "process", error: "plain" }).message).toBe("plain");
  });

  it("truncate keeps short strings and caps long ones", () => {
    expect(truncate("abc", 5)).toBe("abc");
    expect(truncate("abcdefgh", 5)).toBe("abcd…");
    expect(truncate(undefined, 5)).toBeUndefined();
  });
});
