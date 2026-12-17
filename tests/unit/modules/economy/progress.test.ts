import { describe, expect, it } from "vitest";
import {
  cooldownLeft,
  DAILY_BASE,
  DAILY_STREAK_CAP,
  DAILY_STREAK_STEP,
  dailyDecision,
  depositable,
  levelForXp,
  levelProgress,
  levelReward,
  levelsCrossed,
  nextDayStart,
  previousDay,
  rewardMultiplier,
  utcDay,
  vaultCapacity,
  vaultUpgradePrice,
  withMultiplier,
  xpForLevel
} from "../../../../modules/economy/services/progressLogic";

const at = (iso: string) => Date.parse(iso);

describe("levels", () => {
  it("maps XP to levels exactly at every boundary", () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(100);
    expect(xpForLevel(10)).toBe(4_500);
    for (let level = 2; level <= 300; level++) {
      expect(levelForXp(xpForLevel(level))).toBe(level);
      expect(levelForXp(xpForLevel(level) - 1)).toBe(level - 1);
    }
    expect(levelForXp(-5)).toBe(1);
  });

  it("reports progress inside a level", () => {
    expect(levelProgress(150)).toEqual({ level: 2, into: 50, span: 200 });
  });

  it("lists every level crossed, each paying its reward once", () => {
    expect(levelsCrossed(90, 320)).toEqual([2, 3]);
    expect(levelsCrossed(100, 120)).toEqual([]);
    expect(levelReward(3)).toBe(300);
  });
});

describe("vault", () => {
  it("grows with level and expansions", () => {
    expect(vaultCapacity(1, 0)).toBe(10_000);
    expect(vaultCapacity(5, 2)).toBe(10_000 + 4 * 5_000 + 2 * 10_000);
  });

  it("prices expansions higher each time, in steps of 50", () => {
    const prices = [0, 1, 2, 3, 4].map(vaultUpgradePrice);
    expect(prices[0]).toBe(2_500);
    for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeGreaterThan(prices[i - 1]);
    for (const p of prices) expect(p % 50).toBe(0);
  });

  it("deposits only what the wallet has and the vault fits", () => {
    expect(depositable(1_000, 400, 0, 10_000)).toBe(400);
    expect(depositable(1_000, 5_000, 9_500, 10_000)).toBe(500);
    expect(depositable(1_000, 5_000, 10_000, 10_000)).toBe(0);
    expect(depositable(1_000, 5_000, 12_000, 10_000)).toBe(0);
  });
});

describe("daily reward and streak", () => {
  const day1 = at("2026-12-16T23:59:00Z");
  const day2 = at("2026-12-17T00:01:00Z");

  it("pays once per UTC day", () => {
    const first = dailyDecision({ lastDay: null, streak: 0, best: 0 }, day1);
    expect(first).toMatchObject({ ok: true, streak: 1, coins: DAILY_BASE, chest: false, streakLost: false });
    expect(dailyDecision({ lastDay: "2026-12-16", streak: 1, best: 1 }, day1)).toEqual({ ok: false, nextAt: at("2026-12-17T00:00:00Z") });
  });

  it("keeps the streak on the next day, two minutes later too", () => {
    expect(dailyDecision({ lastDay: "2026-12-16", streak: 1, best: 1 }, day2)).toMatchObject({ ok: true, streak: 2, coins: DAILY_BASE + DAILY_STREAK_STEP });
  });

  it("starts over after a skipped day and says so", () => {
    const d = dailyDecision({ lastDay: "2026-12-14", streak: 9, best: 9 }, day2);
    expect(d).toMatchObject({ ok: true, streak: 1, best: 9, streakLost: true });
  });

  it("adds a chest every seventh day and caps the bonus", () => {
    expect(dailyDecision({ lastDay: "2026-12-16", streak: 6, best: 6 }, day2)).toMatchObject({ chest: true, streak: 7 });
    const long = dailyDecision({ lastDay: "2026-12-16", streak: 99, best: 99 }, day2);
    expect(long).toMatchObject({ coins: DAILY_BASE + DAILY_STREAK_STEP * DAILY_STREAK_CAP, best: 100 });
  });

  it("handles month and year edges in UTC", () => {
    expect(previousDay("2027-01-01")).toBe("2026-12-31");
    expect(previousDay("2028-03-01")).toBe("2028-02-29");
    expect(utcDay(at("2026-12-31T23:59:59Z"))).toBe("2026-12-31");
    expect(nextDayStart(at("2026-12-31T12:00:00Z"))).toBe(at("2027-01-01T00:00:00Z"));
  });
});

describe("premium bonus and cooldowns", () => {
  it("adds a quarter for premium, rounded down", () => {
    expect(rewardMultiplier(false)).toBe(1);
    expect(withMultiplier(330, rewardMultiplier(true))).toBe(412);
    expect(withMultiplier(330, rewardMultiplier(false))).toBe(330);
  });

  it("counts down to zero", () => {
    expect(cooldownLeft(null, 10)).toBe(0);
    expect(cooldownLeft(50, 10)).toBe(40);
    expect(cooldownLeft(new Date(5), 10)).toBe(0);
  });
});
