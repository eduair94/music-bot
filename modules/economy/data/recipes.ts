import { ACTIVITIES, type Activity, toolId } from "./items";

/**
 * /craft recipes. Every tool is made from the base materials of its kind
 * (rods: wood + fiber, bows: wood + leather, pickaxes: wood + stone), more
 * of them each tier, plus that tier's metal and a coin fee (a coin sink).
 * Wood comes from hunting, fiber from fishing, stone from mining, metals
 * from mining: a good rod needs all three activities.
 */

export interface Ingredient {
  item: string;
  quantity: number;
}

export interface Recipe {
  /** The item it makes; also the recipe's id. */
  output: string;
  /** How many one craft makes. */
  yields: number;
  inputs: Ingredient[];
  /** Coins one craft costs (burned). */
  coins: number;
}

const SECOND_MATERIAL: Record<Activity, string> = { fish: "fiber", hunt: "leather", mine: "stone" };
/** Tier 4 gem, per tool kind. */
const TIER4_GEM: Record<Activity, string> = { fish: "sapphire", hunt: "emerald", mine: "amethyst" };
const TIER_COINS = [0, 250, 750, 2_000, 6_000];

function metalsFor(activity: Activity, tier: number): Ingredient[] {
  switch (tier) {
    case 2:
      return [{ item: "copper_ore", quantity: 8 }];
    case 3:
      return [
        { item: "iron_ore", quantity: 10 },
        { item: "silver_ore", quantity: 4 }
      ];
    case 4:
      return [
        { item: "gold_ore", quantity: 10 },
        { item: TIER4_GEM[activity], quantity: 3 }
      ];
    case 5:
      return [
        { item: "mythril", quantity: 3 },
        { item: "diamond", quantity: 2 }
      ];
    default:
      return [];
  }
}

function toolRecipe(activity: Activity, tier: number): Recipe {
  // Leather drops less often than fiber or stone: bows ask for fewer.
  const second = SECOND_MATERIAL[activity];
  const secondCount = second === "leather" ? 2 * tier : 3 * tier + 1;
  return {
    output: toolId(activity, tier),
    yields: 1,
    inputs: [{ item: "wood", quantity: 4 * tier + 2 }, { item: second, quantity: secondCount }, ...metalsFor(activity, tier)],
    coins: TIER_COINS[tier - 1]
  };
}

export const RECIPES: readonly Recipe[] = [
  ...ACTIVITIES.flatMap((activity) => [1, 2, 3, 4, 5].map((tier) => toolRecipe(activity, tier))),
  {
    output: "repair_kit",
    yields: 1,
    inputs: [
      { item: "stone", quantity: 6 },
      { item: "leather", quantity: 2 },
      { item: "iron_ore", quantity: 2 }
    ],
    coins: 50
  },
  {
    output: "bait",
    yields: 3,
    inputs: [
      { item: "fiber", quantity: 2 },
      { item: "minnow", quantity: 1 }
    ],
    coins: 0
  },
  {
    output: "luck_charm",
    yields: 1,
    inputs: [
      { item: "amethyst", quantity: 2 },
      { item: "silver_ore", quantity: 3 },
      { item: "fiber", quantity: 4 }
    ],
    coins: 150
  }
];

const byOutput = new Map(RECIPES.map((recipe) => [recipe.output, recipe]));

export function recipeFor(output: string): Recipe | undefined {
  return byOutput.get(output);
}
