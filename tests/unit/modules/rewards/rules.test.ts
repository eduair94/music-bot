import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activeEvent,
  type BadgeFacts,
  BADGE_IDS,
  badgeStates,
  closestBadge,
  earnsPodium,
  newBadges,
  newlyDone,
  nextEvent,
  periodEndOf,
  periodKeyOf,
  shownProgress,
  SKIN_BADGES,
  SKIN_IDS,
  skinUnlocked,
  taskStates,
  tasksFor
} from "../../../../shared/rewards";
import en from "../../../../locales/en.json";
import site from "../../../../dashboard/messages/en/pass.json";

const DAY = 86_400_000;
const at = Date.UTC(2026, 11, 28, 15);

const nothing: BadgeFacts = {
  tasks: 0, fullWeeks: 0, bestStreak: 0, minutes: 0, together: 0, requests: 0, artists: 0,
  podiums: 0, referrals: 0, reports: 0, early: 0, encore: 0, weekend: 0
};

describe("tasks", () => {
  it("are the same all day and all week, and change with the date", () => {
    expect(tasksFor("daily", at)).toEqual(tasksFor("daily", at + 8 * 3_600_000));
    expect(tasksFor("weekly", at)).toEqual(tasksFor("weekly", at + 5 * DAY));
    const days = Array.from({ length: 30 }, (_, i) => JSON.stringify(tasksFor("daily", at + i * DAY)));
    expect(new Set(days).size).toBeGreaterThan(5);
  });

  it("never repeat a metric within a period, so an id names one task", () => {
    for (let i = 0; i < 60; i++) {
      for (const period of ["daily", "weekly"] as const) {
        const ids = tasksFor(period, at + i * DAY).map((t) => t.id);
        expect(ids).toHaveLength(3);
        expect(new Set(ids).size).toBe(3);
      }
    }
  });

  it("end when the next period's key starts", () => {
    for (const period of ["daily", "weekly"] as const) {
      const end = periodEndOf(period, at);
      expect(periodKeyOf(period, end - 1)).toBe(periodKeyOf(period, at));
      expect(periodKeyOf(period, end)).not.toBe(periodKeyOf(period, at));
    }
  });

  it("are done once, at the target", () => {
    const [task] = tasksFor("daily", at);
    const progress = (listen: number, done: string[] = []) => ({ listen, together: 0, request: 0, artists: [], days: [], done });
    expect(newlyDone([task], progress(task.target - 1))).toEqual([]);
    expect(newlyDone([task], progress(task.target))).toEqual([task]);
    expect(newlyDone([task], progress(task.target + 5, [task.id]))).toEqual([]);
    expect(taskStates([task], progress(task.target + 5))[0].value).toBe(task.target);
  });
});

describe("events", () => {
  it("run the New Year's Encore from 30 December to 4 January, across the year", () => {
    expect(activeEvent(Date.UTC(2026, 11, 30, 11, 59))).toBeNull();
    const start = activeEvent(Date.UTC(2026, 11, 30, 12))!;
    expect(start.kind).toBe("encore");
    expect(activeEvent(Date.UTC(2027, 0, 3))!.key).toBe(start.key);
    expect(activeEvent(Date.UTC(2027, 0, 4, 12))).toBeNull();
  });

  it("run a festival weekend from the first Friday of the month, and always have a next one", () => {
    expect(activeEvent(Date.UTC(2027, 1, 5, 12))!.kind).toBe("weekend");
    expect(activeEvent(Date.UTC(2027, 1, 8, 12))).toBeNull();
    for (let i = 0; i < 400; i += 3) expect(nextEvent(at + i * DAY).startsAt).toBeGreaterThan(at + i * DAY);
  });
});

describe("badges and skins", () => {
  it("are earned at the target and never twice", () => {
    expect(newBadges({ ...nothing, bestStreak: 7 }, [])).toEqual(["streak_3", "streak_7"]);
    expect(newBadges({ ...nothing, bestStreak: 7 }, ["streak_3"])).toEqual(["streak_7"]);
    expect(newBadges(nothing, [])).toEqual([]);
  });

  it("stay owned when the fact behind them goes down", () => {
    const state = badgeStates(nothing, ["promoter_1"]).find((b) => b.id === "promoter_1")!;
    expect(state).toMatchObject({ owned: true, value: 1 });
  });

  it("name the closest badge among the ones started", () => {
    expect(closestBadge(badgeStates(nothing, []))).toBeNull();
    expect(closestBadge(badgeStates({ ...nothing, minutes: 540, bestStreak: 1 }, []))!.id).toBe("hours_10");
  });

  it("show listening progress in hours, like their descriptions", () => {
    const states = badgeStates({ ...nothing, minutes: 1_130, requests: 9 }, []);
    const shown = (id: string) => shownProgress(states.find((b) => b.id === id)!);
    expect(shown("hours_50")).toEqual({ value: 18, target: 50 });
    expect(shown("requests_50")).toEqual({ value: 9, target: 50 });
  });

  it("unlock a skin only with its badge", () => {
    expect(skinUnlocked("tourbus", ["doors_open"])).toBe(false);
    expect(skinUnlocked("tourbus", ["promoter_1"])).toBe(true);
  });

  it("put nobody on a podium of a crowd too small", () => {
    expect(earnsPodium(1, 1)).toBe(false);
    expect(earnsPodium(3, 5)).toBe(true);
    expect(earnsPodium(4, 5)).toBe(false);
  });

  it("have art for the bot and the site, and the same English names on both", () => {
    const root = join(__dirname, "..", "..", "..", "..");
    for (const [kind, ids] of [["badges", BADGE_IDS], ["skins", SKIN_IDS]] as const) {
      for (const id of ids) {
        expect(existsSync(join(root, "assets", "profile", kind, `${id}.webp`)), id).toBe(true);
        expect(existsSync(join(root, "dashboard", "public", "pass", kind, `${id}.webp`)), id).toBe(true);
      }
    }
    expect(Object.keys(en.rewards.badge)).toEqual([...BADGE_IDS]);
    expect(Object.keys(en.rewards.skin)).toEqual(Object.keys(SKIN_BADGES));
    expect(site.badge).toEqual(en.rewards.badge);
    expect(site.skin).toEqual(en.rewards.skin);
  });
});
