import { createRequire } from "module";
import { describe, expect, it } from "vitest";

// The collector is a plain script the runner pipes into the prod container;
// required here, it only hands over its pure parts.
const { returningServers } = createRequire(import.meta.url)("../../scripts/weekly-report/collect-bot.js") as {
  returningServers: (
    rows: { _id: string; days: string[] }[],
    start: Date,
    prevStart: Date
  ) => { playedThisWeek: number; playedLastWeek: number; cameBack: number; firstSeen: number; daysPlayed: Record<string, number> };
};

// The report of Monday 2026-12-07: this week is 11-30..12-06, the one before 11-23..11-29.
const start = new Date("2026-11-30T00:00:00Z");
const prevStart = new Date("2026-11-23T00:00:00Z");

describe("servers that came back, in the weekly report", () => {
  it("tells a server that came back from one seen for the first time", () => {
    const report = returningServers(
      [
        { _id: "came-back", days: ["2026-11-25", "2026-12-01", "2026-12-04"] },
        { _id: "new", days: ["2026-12-03"] },
        { _id: "gone", days: ["2026-11-24", "2026-11-27"] },
        { _id: "back-after-a-gap", days: ["2026-11-12", "2026-12-02", "2026-12-05", "2026-12-06"] }
      ],
      start,
      prevStart
    );

    expect(report).toEqual({
      playedThisWeek: 3,
      playedLastWeek: 2,
      cameBack: 1,
      firstSeen: 1,
      daysPlayed: { "1": 1, "2": 1, "3+": 1 }
    });
  });

  it("puts the first day of the week in this week and the day before in the last", () => {
    const report = returningServers([{ _id: "edge", days: ["2026-11-29", "2026-11-30"] }], start, prevStart);

    expect(report).toMatchObject({ playedThisWeek: 1, playedLastWeek: 1, cameBack: 1, firstSeen: 0, daysPlayed: { "1": 1 } });
  });

  it("does not count as last week what is older than it", () => {
    const report = returningServers([{ _id: "old", days: ["2026-11-22", "2026-12-01"] }], start, prevStart);

    expect(report).toMatchObject({ playedLastWeek: 0, cameBack: 0, firstSeen: 0 });
  });

  it("is all zeros for a week nobody played", () => {
    expect(returningServers([], start, prevStart)).toEqual({
      playedThisWeek: 0,
      playedLastWeek: 0,
      cameBack: 0,
      firstSeen: 0,
      daysPlayed: { "1": 0, "2": 0, "3+": 0 }
    });
  });
});
