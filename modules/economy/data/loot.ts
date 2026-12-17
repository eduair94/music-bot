import type { Activity, Rarity } from "./items";

/**
 * Odds and pacing of /fish, /hunt and /mine. The rules that use these live
 * in services/lootLogic.ts.
 */

export interface ActivityConfig {
  /** Time between two uses. */
  cooldownMs: number;
  /** Material that may drop beside the catch. */
  materials: Array<{ id: string; chance: number; min: number; max: number }>;
  /** Chance of junk instead of a catch, by tool tier (index = tier). Fishing only. */
  junkChance?: readonly number[];
}

export const ACTIVITY_CONFIG: Record<Activity, ActivityConfig> = {
  fish: {
    cooldownMs: 40_000,
    materials: [{ id: "fiber", chance: 0.4, min: 1, max: 2 }],
    junkChance: [0.14, 0.1, 0.07, 0.05, 0.03, 0.02]
  },
  hunt: {
    cooldownMs: 40_000,
    materials: [
      { id: "wood", chance: 0.4, min: 1, max: 2 },
      { id: "leather", chance: 0.25, min: 1, max: 1 }
    ]
  },
  mine: {
    cooldownMs: 40_000,
    materials: [{ id: "stone", chance: 0.45, min: 1, max: 3 }]
  }
};

/** Base weight of each rarity before tool tier and luck. */
export const RARITY_WEIGHTS: Record<Rarity, number> = {
  common: 600,
  uncommon: 260,
  rare: 100,
  epic: 30,
  legendary: 8,
  mythic: 2
};

/**
 * Each tier (and each luck step) adds this to a multiplier on rare-and-up
 * classes, raised to the class's distance above uncommon. At 0.15 a mythril
 * tool finds mythic about 1.5% of the time (2% with luck) and a gathering roll
 * is worth ~140 coins; 0.3 made mythic 5-7% and a roll ~300-400 coins.
 */
export const TIER_BOOST = 0.15;

/** Chance the catch gets away, by tool tier (index = tier). */
export const MISS_CHANCE = [0.22, 0.17, 0.13, 0.1, 0.07, 0.05];

/** Luck charm or bait: fewer misses. */
export const LUCK_MISS_CUT = 0.04;

/** Economy XP for a catch of each rarity; a miss still teaches a little. */
export const RARITY_XP: Record<Rarity, number> = {
  common: 4,
  uncommon: 7,
  rare: 12,
  epic: 25,
  legendary: 60,
  mythic: 150
};
export const MISS_XP = 1;

/** What a chest holds: catches from every activity, rolled as with an iron tool and luck, plus coins. */
export const CHEST = { rolls: 3, tier: 3, coinsMin: 100, coinsMax: 400 };
