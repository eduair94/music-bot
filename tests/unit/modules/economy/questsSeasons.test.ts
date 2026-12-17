import { describe, expect, it } from "vitest";
import { LISTENING_METRICS, QUESTS_PER_PERIOD } from "../../../../modules/economy/data/quests";
import { SEASON_TIER_DEFS } from "../../../../modules/economy/data/seasons";
import {
  allDoneClaimId,
  claimPlan,
  periodEnd,
  periodKeys,
  questIncrements,
  questStatus,
  questsFor,
  staleClaims,
  stalePeriodKeys
} from "../../../../modules/economy/services/questLogic";
import { nextTier, rolloverFor, seasonEnd, seasonId, seasonStart, tierFor } from "../../../../modules/economy/services/seasonLogic";

const NOW = Date.parse("2026-12-17T15:00:00Z"); // a Thursday

describe("quests", () => {
  it("keys counters by UTC day and ISO week", () => {
    expect(periodKeys(NOW)).toEqual({ daily: "d2026-12-17", weekly: "w2026-W51" });
    expect(periodEnd("daily", NOW)).toBe(Date.parse("2026-12-18T00:00:00Z"));
    expect(periodEnd("weekly", NOW)).toBe(Date.parse("2026-12-21T00:00:00Z"));
    expect(periodEnd("weekly", Date.parse("2026-12-21T00:00:00Z"))).toBe(Date.parse("2026-12-28T00:00:00Z"));
  });

  it("gives each person the same three quests all period, one about listening", () => {
    for (const period of ["daily", "weekly"] as const) {
      const quests = questsFor("user-1", period, NOW);
      expect(quests).toEqual(questsFor("user-1", period, NOW + 3_600_000));
      expect(quests).toHaveLength(QUESTS_PER_PERIOD);
      expect(new Set(quests.map((q) => q.metric)).size).toBe(QUESTS_PER_PERIOD);
      expect(quests.filter((q) => LISTENING_METRICS.includes(q.metric))).toHaveLength(1);
      quests.forEach((q, i) => {
        expect(q.id).toBe(`${periodKeys(NOW)[period]}:${i}`);
        expect(q.coins % 10).toBe(0);
        expect(q.coins).toBeGreaterThan(0);
        expect(q.xp).toBeGreaterThan(0);
      });
    }
  });

  it("varies between people and days", () => {
    const sets = new Set<string>();
    for (let u = 0; u < 30; u++) sets.add(JSON.stringify(questsFor(`user-${u}`, "daily", NOW).map((q) => [q.metric, q.target])));
    expect(sets.size).toBeGreaterThan(5);
    expect(questsFor("user-1", "daily", NOW)[0].id).not.toBe(questsFor("user-1", "daily", NOW + 86_400_000)[0].id);
  });

  it("plans a claim of done quests, and each period's all-done bonus once", () => {
    const quests = questsFor("user-1", "daily", NOW);
    const full = { [quests[0].periodKey]: Object.fromEntries(quests.map((q) => [q.metric, q.target])) };
    const half = { [quests[0].periodKey]: { [quests[0].metric]: quests[0].target, [quests[1].metric]: quests[1].target - 1 } };

    const partial = claimPlan(quests.map((q) => questStatus(q, half, [])), []);
    expect(partial).toEqual({ ids: [quests[0].id], coins: quests[0].coins, xp: quests[0].xp, chests: 0 });

    const claims = [quests[0].id];
    const rest = claimPlan(quests.map((q) => questStatus(q, full, claims)), claims);
    expect(rest.ids).toEqual([quests[1].id, quests[2].id, allDoneClaimId(quests[0].periodKey)]);
    expect(rest.coins).toBe(quests[1].coins + quests[2].coins);
    expect(rest.chests).toBe(1);

    const all = [...claims, ...rest.ids];
    expect(claimPlan(quests.map((q) => questStatus(q, full, all)), all)).toEqual({ ids: [], coins: 0, xp: 0, chests: 0 });
  });

  it("caps progress at the target", () => {
    const [quest] = questsFor("user-1", "weekly", NOW);
    const status = questStatus(quest, { [quest.periodKey]: { [quest.metric]: quest.target * 5 } }, []);
    expect(status).toMatchObject({ progress: quest.target, done: true, claimed: false });
  });

  it("counts toward both current periods and drops old ones", () => {
    expect(questIncrements("listen", 1, NOW)).toEqual({ "quests.d2026-12-17.listen": 1, "quests.w2026-W51.listen": 1 });
    expect(questIncrements("listen", 0, NOW)).toEqual({});
    expect(stalePeriodKeys({ "d2026-12-16": {}, "d2026-12-17": {}, "w2026-W51": {}, "w2026-W50": {} }, NOW)).toEqual(["d2026-12-16", "w2026-W50"]);
    expect(staleClaims(["d2026-12-16:0", "d2026-12-17:all", "w2026-W51:1"], NOW)).toEqual(["d2026-12-16:0"]);
  });
});

describe("seasons", () => {
  it("are UTC calendar months", () => {
    expect(seasonId(NOW)).toBe("2026-12");
    expect(seasonStart("2026-12")).toBe(Date.parse("2026-12-01T00:00:00Z"));
    expect(seasonEnd("2026-12")).toBe(Date.parse("2027-01-01T00:00:00Z"));
    expect(seasonId(seasonEnd("2026-12") - 1)).toBe("2026-12");
  });

  it("reaches tiers by points", () => {
    expect(tierFor(0)).toBeNull();
    expect(tierFor(SEASON_TIER_DEFS[0].points)!.id).toBe("bronze");
    expect(tierFor(SEASON_TIER_DEFS[2].points - 1)!.id).toBe("silver");
    expect(tierFor(10_000_000)!.id).toBe("legend");
    expect(nextTier(0)!.id).toBe("bronze");
    expect(nextTier(10_000_000)).toBeNull();
    for (let i = 1; i < SEASON_TIER_DEFS.length; i++) {
      expect(SEASON_TIER_DEFS[i].points).toBeGreaterThan(SEASON_TIER_DEFS[i - 1].points);
      expect(SEASON_TIER_DEFS[i].reward.coins).toBeGreaterThan(SEASON_TIER_DEFS[i - 1].reward.coins);
    }
  });

  it("closes an older season once with its tier's reward", () => {
    expect(rolloverFor({ id: "2026-12", points: 99_000 }, NOW)).toBeNull();
    expect(rolloverFor({ id: null, points: 0 }, NOW)).toBeNull();
    const gold = rolloverFor({ id: "2026-11", points: 20_000 }, NOW)!;
    expect(gold).toMatchObject({ ended: "2026-11", points: 20_000, tier: { id: "gold" } });
    expect(gold.reward).toEqual(SEASON_TIER_DEFS.find((t) => t.id === "gold")!.reward);
    expect(rolloverFor({ id: "2025-01", points: 10 }, NOW)).toMatchObject({ tier: null, reward: { coins: 0, chests: 0 } });
    // A restart in a new year still sees the old season as older.
    expect(rolloverFor({ id: "2026-12", points: 5_000 }, Date.parse("2027-01-01T00:00:01Z"))!.ended).toBe("2026-12");
  });
});
