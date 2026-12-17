import { type Activity, catchesOf, type ItemDef, RARITIES, type Rarity } from "../data/items";
import { ACTIVITY_CONFIG, CHEST, LUCK_MISS_CUT, MISS_CHANCE, MISS_XP, RARITY_WEIGHTS, RARITY_XP, TIER_BOOST } from "../data/loot";
import { pickWeighted, randInt, type Rng } from "./rng";

/**
 * Pure loot rules for /fish, /hunt, /mine and chests: whether something
 * bites, its rarity, the item, the material beside it and the XP.
 */

export interface RollOptions {
  /** Equipped tool tier, 0 without one. */
  tier: number;
  /** A luck charge is spent on this roll. */
  luck?: boolean;
  /** A bait charge is spent on this roll (fishing). */
  bait?: boolean;
}

export interface MaterialDrop {
  itemId: string;
  quantity: number;
}

export type CatchResult =
  | { kind: "miss"; xp: number; materials: MaterialDrop[] }
  | { kind: "catch"; itemId: string; rarity: Rarity; quantity: number; xp: number; materials: MaterialDrop[] };

const clampTier = (tier: number) => Math.max(0, Math.min(MISS_CHANCE.length - 1, Math.floor(tier)));

/** Luck steps on top of the tool: a charm and bait add one each. */
export function luckSteps(options: RollOptions): number {
  return (options.luck ? 1 : 0) + (options.bait ? 1 : 0);
}

export function missChance(options: RollOptions): number {
  return Math.max(0.02, MISS_CHANCE[clampTier(options.tier)] - LUCK_MISS_CUT * luckSteps(options));
}

/**
 * Rarity weights for a roll: rare-and-up classes grow with tier and luck,
 * and a class with nothing the tool can reach (minTier) is out.
 */
export function rarityWeights(activity: Activity, options: RollOptions): Array<{ value: Rarity; weight: number }> {
  const boost = 1 + TIER_BOOST * (clampTier(options.tier) + luckSteps(options));
  const reachable = new Set(
    catchesOf(activity)
      .filter((item) => item.kind === "catch" && (item.minTier ?? 0) <= options.tier)
      .map((item) => item.rarity)
  );
  return RARITIES.map((rarity, index) => ({
    value: rarity,
    weight: reachable.has(rarity) ? RARITY_WEIGHTS[rarity] * boost ** Math.max(0, index - 1) : 0
  }));
}

function pickFrom(rng: Rng, items: ItemDef[]): ItemDef {
  return items[Math.floor(rng() * items.length)];
}

function rollMaterials(activity: Activity, rng: Rng): MaterialDrop[] {
  const drops: MaterialDrop[] = [];
  for (const material of ACTIVITY_CONFIG[activity].materials) {
    if (rng() < material.chance) drops.push({ itemId: material.id, quantity: randInt(rng, material.min, material.max) });
  }
  return drops;
}

/** One use of /fish, /hunt or /mine. */
export function rollCatch(activity: Activity, options: RollOptions, rng: Rng): CatchResult {
  const materials = rollMaterials(activity, rng);
  if (rng() < missChance(options)) return { kind: "miss", xp: MISS_XP, materials };

  const pool = catchesOf(activity);
  const junkChance = ACTIVITY_CONFIG[activity].junkChance?.[clampTier(options.tier)] ?? 0;
  if (junkChance > 0 && rng() < junkChance) {
    const junk = pickFrom(rng, pool.filter((item) => item.kind === "junk"));
    return { kind: "catch", itemId: junk.id, rarity: junk.rarity, quantity: 1, xp: MISS_XP, materials };
  }

  const rarity = pickWeighted(rng, rarityWeights(activity, options));
  const candidates = pool.filter((item) => item.kind === "catch" && item.rarity === rarity && (item.minTier ?? 0) <= options.tier);
  const item = pickFrom(rng, candidates);
  // Commons come in small schools and veins.
  const quantity = rarity === "common" ? randInt(rng, 1, 2) : 1;
  return { kind: "catch", itemId: item.id, rarity, quantity, xp: RARITY_XP[rarity], materials };
}

export interface ChestContents {
  coins: number;
  items: MaterialDrop[];
}

/** What a chest holds: a few catches from any activity, rolled with a good tool and luck, plus coins. */
export function openChest(rng: Rng): ChestContents {
  const items = new Map<string, number>();
  const activities: Activity[] = ["fish", "hunt", "mine"];
  for (let i = 0; i < CHEST.rolls; i++) {
    const activity = activities[Math.floor(rng() * activities.length)];
    const rarity = pickWeighted(rng, rarityWeights(activity, { tier: CHEST.tier, luck: true }));
    const candidates = catchesOf(activity).filter((item) => item.kind === "catch" && item.rarity === rarity && (item.minTier ?? 0) <= CHEST.tier);
    const item = pickFrom(rng, candidates);
    items.set(item.id, (items.get(item.id) ?? 0) + 1);
  }
  return {
    coins: randInt(rng, CHEST.coinsMin, CHEST.coinsMax),
    items: [...items].map(([itemId, quantity]) => ({ itemId, quantity }))
  };
}
