import { describe, expect, it } from "vitest";
import { buildUsageReport, clampUsageDays, type UsageReportInput } from "./usage";

const NOW = Date.parse("2026-11-28T20:00:00.000Z");
const actives = (guilds: number, users: number, listeners: number) => ({ guilds, users, listeners });

const base = (over: Partial<UsageReportInput> = {}): UsageReportInput => ({
  days: 7,
  now: NOW,
  snapshots: [],
  today: null,
  actives: null,
  peak: null,
  totals: null,
  live: null,
  liveSince: null,
  sources: { redis: true, mongo: true },
  ...over,
});

describe("clampUsageDays", () => {
  it("accepts the offered windows only", () => {
    expect(clampUsageDays("7")).toBe(7);
    expect(clampUsageDays("90")).toBe(90);
    expect(clampUsageDays("12")).toBe(30);
    expect(clampUsageDays(null)).toBe(30);
  });
});

describe("buildUsageReport", () => {
  it("fills every day of the window, oldest first, with gaps as null", () => {
    const r = buildUsageReport(base());
    expect(r.series).toHaveLength(7);
    expect(r.from).toBe("2026-11-22");
    expect(r.to).toBe("2026-11-28");
    expect(r.series.every((p) => p.source === null && p.activeUsers === null)).toBe(true);
  });

  it("hides listeners and voice figures on days rebuilt from events", () => {
    const r = buildUsageReport(
      base({
        snapshots: [
          { date: "2026-11-26", usageSource: "events", activeGuilds: 2, activeUsers: 3, listeners: 0, plays: 10, wauUsers: 4 },
          { date: "2026-11-27", usageSource: "live", activeGuilds: 1, activeUsers: 5, listeners: 4, plays: 6, peakVoiceChannels: 2, listeningMinutes: 120, voiceSessions: 3 },
        ],
      })
    );
    const [events, live] = r.series.filter((p) => p.source);
    expect(events).toMatchObject({ date: "2026-11-26", activeUsers: 3, listeners: null, peakVoiceChannels: null, wauUsers: 4 });
    expect(live).toMatchObject({ date: "2026-11-27", listeners: 4, peakVoiceChannels: 2, listeningMinutes: 120 });
    // Plays count on both kinds of day; listening only on live days.
    expect(r.window).toEqual({ listeningMinutes: 120, plays: 16, voiceSessions: 3, peakVoiceChannels: 2, peakListeners: 0 });
  });

  it("takes today from Redis over the hourly snapshot, with live rolling actives", () => {
    const r = buildUsageReport(
      base({
        snapshots: [{ date: "2026-11-28", usageSource: "live", activeGuilds: 1, activeUsers: 1, listeners: 1, plays: 1 }],
        today: {
          date: "2026-11-28",
          activeGuilds: 3,
          activeUsers: 8,
          listeners: 6,
          commandUsers: 2,
          plays: 9,
          peakVoiceChannels: 3,
          peakListeners: 7,
          listeningMinutes: 300,
          voiceMinutes: 90,
          voiceSessions: 4,
        },
        actives: { today: actives(3, 8, 6), d7: actives(5, 12, 9), d30: actives(9, 30, 20) },
      })
    );
    const today = r.series[r.series.length - 1];
    expect(today).toMatchObject({ source: "live", activeGuilds: 3, activeUsers: 8, listeners: 6, wauUsers: 12, mauUsers: 30 });
    expect(r.window.peakListeners).toBe(7);
  });
});
