import { describe, expect, it } from "vitest";
import { ACTIVITIES, type Activity, itemDef, RARITIES, type Rarity } from "../../../../modules/economy/data/items";
import { CHEST, MISS_CHANCE, RARITY_XP } from "../../../../modules/economy/data/loot";
import { missChance, openChest, rarityWeights, rollCatch, type RollOptions } from "../../../../modules/economy/services/lootLogic";
import { hashSeed, pickWeighted, randInt, seededRng } from "../../../../modules/economy/services/rng";

const N = 20_000;

function tally(activity: Activity, options: RollOptions, seed = 1) {
  const rng = seededRng(seed);
  const rarity: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 };
  let miss = 0;
  let junk = 0;
  for (let i = 0; i < N; i++) {
    const roll = rollCatch(activity, options, rng);
    if (roll.kind === "miss") miss++;
    else if (itemDef(roll.itemId)!.kind === "junk") junk++;
    else rarity[roll.rarity]++;
  }
  return { miss: miss / N, junk: junk / N, rarity };
}

describe("seeded randomness", () => {
  it("repeats the same rolls for the same seed", () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const rollsA = Array.from({ length: 20 }, () => rollCatch("fish", { tier: 2 }, a));
    const rollsB = Array.from({ length: 20 }, () => rollCatch("fish", { tier: 2 }, b));
    expect(rollsA).toEqual(rollsB);
  });

  it("stays in [0, 1) and spreads evenly", () => {
    const rng = seededRng(7);
    let sum = 0;
    for (let i = 0; i < 10_000; i++) {
      const x = rng();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      sum += x;
    }
    expect(sum / 10_000).toBeCloseTo(0.5, 1);
  });

  it("hashes strings to stable seeds", () => {
    expect(hashSeed("user|d2026-12-17")).toBe(hashSeed("user|d2026-12-17"));
    expect(hashSeed("a")).not.toBe(hashSeed("b"));
  });

  it("picks by weight and never a zero weight", () => {
    const rng = seededRng(3);
    const counts = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 10_000; i++) counts[pickWeighted(rng, [{ value: "a" as const, weight: 3 }, { value: "b" as const, weight: 1 }, { value: "c" as const, weight: 0 }])]++;
    expect(counts.c).toBe(0);
    expect(counts.a / counts.b).toBeGreaterThan(2.6);
    expect(counts.a / counts.b).toBeLessThan(3.4);
    expect(() => pickWeighted(rng, [{ value: 1, weight: 0 }])).toThrow();
  });

  it("rolls integers with both ends included", () => {
    const rng = seededRng(5);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) seen.add(randInt(rng, 1, 6));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("loot tables", () => {
  it("misses about as often as the tier says, less with luck", () => {
    for (const tier of [0, 3, 5]) expect(tally("hunt", { tier }).miss).toBeCloseTo(MISS_CHANCE[tier], 1);
    expect(missChance({ tier: 0, luck: true, bait: true })).toBeLessThan(missChance({ tier: 0 }));
    expect(missChance({ tier: 5, luck: true, bait: true })).toBeGreaterThanOrEqual(0.02);
  });

  it("keeps epic and rarer out of reach without the tool tier", () => {
    for (const activity of ACTIVITIES) {
      const weights = Object.fromEntries(rarityWeights(activity, { tier: 0 }).map((w) => [w.value, w.weight]));
      expect(weights.epic).toBe(0);
      expect(weights.legendary).toBe(0);
      expect(weights.mythic).toBe(0);
      expect(weights.common).toBeGreaterThan(0);
      const top = Object.fromEntries(rarityWeights(activity, { tier: 5 }).map((w) => [w.value, w.weight]));
      for (const rarity of RARITIES) expect(top[rarity], `${activity} ${rarity}`).toBeGreaterThan(0);
    }
    const noTool = tally("mine", { tier: 0 });
    expect(noTool.rarity.epic + noTool.rarity.legendary + noTool.rarity.mythic).toBe(0);
  });

  it("finds rarer things with a better tool and with luck", () => {
    const rare = (t: ReturnType<typeof tally>) => (t.rarity.rare + t.rarity.epic + t.rarity.legendary + t.rarity.mythic) / N;
    const t1 = tally("mine", { tier: 1 });
    const t5 = tally("mine", { tier: 5 });
    const t5Lucky = tally("mine", { tier: 5, luck: true });
    expect(rare(t5)).toBeGreaterThan(rare(t1));
    expect(rare(t5Lucky)).toBeGreaterThan(rare(t5));
    expect(t5.rarity.mythic).toBeGreaterThan(0);
    // Mythic stays rare even at the top.
    expect(t5Lucky.rarity.mythic / N).toBeLessThan(0.025);
  });

  it("only fishing brings up junk, and less of it with a better rod", () => {
    expect(tally("hunt", { tier: 0 }).junk).toBe(0);
    expect(tally("mine", { tier: 0 }).junk).toBe(0);
    expect(tally("fish", { tier: 0 }).junk).toBeGreaterThan(tally("fish", { tier: 5 }).junk);
  });

  it("returns the activity's own items with sane quantities, XP and materials", () => {
    const rng = seededRng(11);
    for (const activity of ACTIVITIES) {
      for (let i = 0; i < 2_000; i++) {
        const roll = rollCatch(activity, { tier: 3 }, rng);
        for (const drop of roll.materials) {
          expect(itemDef(drop.itemId)!.kind).toBe("material");
          expect(drop.quantity).toBeGreaterThan(0);
        }
        if (roll.kind === "miss") continue;
        const def = itemDef(roll.itemId)!;
        expect(def.activity).toBe(activity);
        expect(def.minTier ?? 0).toBeLessThanOrEqual(3);
        expect(roll.quantity).toBeGreaterThanOrEqual(1);
        expect(roll.quantity).toBeLessThanOrEqual(roll.rarity === "common" ? 2 : 1);
        if (def.kind === "catch") expect(roll.xp).toBe(RARITY_XP[roll.rarity]);
      }
    }
  });

  it("drops each activity's materials (wood from hunting, fiber from fishing, stone from mining)", () => {
    const rng = seededRng(2);
    const found = (activity: Activity) => {
      const ids = new Set<string>();
      for (let i = 0; i < 500; i++) for (const d of rollCatch(activity, { tier: 0 }, rng).materials) ids.add(d.itemId);
      return ids;
    };
    expect(found("fish").has("fiber")).toBe(true);
    expect(found("hunt").has("wood")).toBe(true);
    expect(found("hunt").has("leather")).toBe(true);
    expect(found("mine").has("stone")).toBe(true);
  });

  it("fills a chest with catches and coins", () => {
    const rng = seededRng(9);
    for (let i = 0; i < 200; i++) {
      const chest = openChest(rng);
      expect(chest.coins).toBeGreaterThanOrEqual(CHEST.coinsMin);
      expect(chest.coins).toBeLessThanOrEqual(CHEST.coinsMax);
      expect(chest.items.reduce((sum, d) => sum + d.quantity, 0)).toBe(CHEST.rolls);
      for (const d of chest.items) expect(itemDef(d.itemId)!.kind).toBe("catch");
    }
  });
});
