import { describe, expect, it } from "vitest";
import { rollupDays, usageFromEvents, type EventDay } from "../../services/usage/logic";
import {
  daysEndingOn,
  lastUtcDays,
  listeningHours,
  minuteBucket,
  msUntilNextSample,
  newSessions,
  summarizeVoice,
  USAGE_SAMPLE_OFFSET_MS,
  usageDayFrom,
  usageKeys,
  usagePeakFrom,
  usageTotalsFrom,
  utcDay
} from "../../shared/usage";

describe("usage day math", () => {
  it("formats UTC days and windows", () => {
    expect(utcDay(Date.parse("2026-11-28T23:59:59.000Z"))).toBe("2026-11-28");
    expect(daysEndingOn("2026-03-01", 3)).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
    expect(lastUtcDays(2, Date.parse("2026-11-28T10:00:00.000Z"))).toEqual(["2026-11-27", "2026-11-28"]);
    expect(rollupDays(Date.parse("2026-12-01T00:30:00.000Z"))).toEqual(["2026-11-30", "2026-12-01"]);
  });

  it("aligns every instance on the same second of the minute", () => {
    const minute = Date.parse("2026-11-28T18:00:00.000Z");
    expect(msUntilNextSample(minute)).toBe(USAGE_SAMPLE_OFFSET_MS);
    expect(msUntilNextSample(minute + USAGE_SAMPLE_OFFSET_MS)).toBe(0);
    expect(msUntilNextSample(minute + USAGE_SAMPLE_OFFSET_MS + 1000)).toBe(59_000);
    // Samples land at :05, so two instances share one bucket.
    expect(minuteBucket(minute + 5_000)).toBe(minuteBucket(minute + 5_900));
  });

  it("keys days and sets apart", () => {
    expect(usageKeys.day("2026-11-28")).toBe("usage:day:2026-11-28");
    expect(usageKeys.set("2026-11-28", "listeners")).toBe("usage:listeners:2026-11-28");
  });
});

describe("summarizeVoice", () => {
  it("counts only channels that are playing", () => {
    const s = summarizeVoice([
      { guildId: "g1", channelId: "c1", playing: true, listenerIds: ["u1", "u2"] },
      { guildId: "g2", channelId: "c2", playing: false, listenerIds: ["u3"] },
      { guildId: "g3", channelId: "c3", playing: true, listenerIds: ["u1"] },
      { guildId: "g4", channelId: null, playing: true, listenerIds: [] }
    ]);
    expect(s.voiceChannels).toBe(2);
    expect(s.listeners).toBe(3);
    expect(s.listenerIds.sort()).toEqual(["u1", "u2"]);
    expect(s.guildIds).toEqual(["g1", "g3"]);
    expect(s.channelKeys).toEqual(["g1:c1", "g3:c3"]);
  });

  it("is empty with no connections", () => {
    expect(summarizeVoice([])).toEqual({ voiceChannels: 0, listeners: 0, guildIds: [], listenerIds: [], channelKeys: [] });
  });

  it("counts a session when a channel starts playing", () => {
    expect(newSessions(new Set(["g1:c1"]), ["g1:c1", "g2:c2"])).toBe(1);
    expect(newSessions(new Set(), [])).toBe(0);
  });
});

describe("parsing Redis hashes", () => {
  it("reads a day hash with set sizes", () => {
    const day = usageDayFrom(
      "2026-11-28",
      { plays: "12", listeningMinutes: "90", peakVoiceChannels: "3", junk: "x" },
      { guilds: 2, users: 5, listeners: 4, commandUsers: 1 }
    );
    expect(day).toMatchObject({ date: "2026-11-28", activeGuilds: 2, activeUsers: 5, plays: 12, listeningMinutes: 90, peakVoiceChannels: 3, voiceSessions: 0 });
  });

  it("reads peaks and totals, missing fields as zero", () => {
    expect(usagePeakFrom({ peakVoiceChannels: "4", peakVoiceChannelsAt: "2026-11-28T18:00:05.000Z" })).toEqual({
      voiceChannels: 4,
      voiceChannelsAt: "2026-11-28T18:00:05.000Z",
      listeners: 0,
      listenersAt: null
    });
    expect(usageTotalsFrom(null)).toEqual({ listeningMinutes: 0, voiceMinutes: 0, voiceSessions: 0, plays: 0 });
    expect(listeningHours(179)).toBe(2);
    expect(listeningHours(-5)).toBe(0);
  });
});

describe("usageFromEvents", () => {
  const days: EventDay[] = [
    { date: "2026-11-01", guilds: ["g1"], commandUsers: ["a"], requesters: ["a", "b"], plays: 5 },
    { date: "2026-11-05", guilds: ["g1", "g2", "g2"], commandUsers: ["c"], requesters: [], plays: 2 },
    { date: "2026-11-20", guilds: ["g3"], commandUsers: [], requesters: ["d"], plays: 1 }
  ];

  it("counts each person once per day across commands and requests", () => {
    const rows = usageFromEvents(days);
    expect(rows[0]).toMatchObject({ date: "2026-11-01", activeGuilds: 1, activeUsers: 2, commandUsers: 1, plays: 5 });
    expect(rows[1]).toMatchObject({ activeGuilds: 2, activeUsers: 1 });
  });

  it("rolls weekly and monthly windows over the days it has", () => {
    const rows = usageFromEvents(days);
    // Nov 5: the week covers Nov 1 and Nov 5.
    expect(rows[1]).toMatchObject({ wauGuilds: 2, wauUsers: 3, mauGuilds: 2, mauUsers: 3 });
    // Nov 20: the week has only Nov 20; the month reaches back to Nov 1.
    expect(rows[2]).toMatchObject({ wauGuilds: 1, wauUsers: 1, mauGuilds: 3, mauUsers: 4 });
  });

  it("sorts by date", () => {
    expect(usageFromEvents([...days].reverse()).map((r) => r.date)).toEqual(["2026-11-01", "2026-11-05", "2026-11-20"]);
  });
});
