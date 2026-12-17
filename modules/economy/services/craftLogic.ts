import { type Activity, itemDef } from "../data/items";
import type { Recipe } from "../data/recipes";

/**
 * Pure crafting and tool rules: what a recipe still needs, how many can be
 * made, and whether a new tool should replace the equipped one.
 */

export type Holdings = Readonly<Record<string, number | undefined>>;

export interface Shortfall {
  item: string;
  need: number;
  have: number;
}

/** Ingredients missing to craft `times` of a recipe (empty = ready). Coins are checked apart. */
export function shortfall(recipe: Recipe, items: Holdings, times = 1): Shortfall[] {
  return recipe.inputs
    .map((input) => ({ item: input.item, need: input.quantity * times, have: Math.max(0, items[input.item] ?? 0) }))
    .filter((row) => row.have < row.need);
}

/** How many times the recipe can be made with what the person holds. */
export function maxCrafts(recipe: Recipe, items: Holdings, wallet: number): number {
  let max = Number.POSITIVE_INFINITY;
  for (const input of recipe.inputs) max = Math.min(max, Math.floor(Math.max(0, items[input.item] ?? 0) / input.quantity));
  if (recipe.coins > 0) max = Math.min(max, Math.floor(Math.max(0, wallet) / recipe.coins));
  return Number.isFinite(max) ? max : 0;
}

export interface EquippedTool {
  item: string;
  durability: number;
}

function tierOf(itemId: string | null | undefined): number {
  return (itemId && itemDef(itemId)?.tool?.tier) || 0;
}

/** A new tool goes on when the slot is empty or holds a lower tier. */
export function shouldEquip(current: EquippedTool | null | undefined, newTool: string): boolean {
  if (!current?.item) return true;
  return tierOf(newTool) > tierOf(current.item);
}

/** A tool coming off the slot goes back to the inventory only if unused; a worn one is recycled. */
export function returnsToInventory(current: EquippedTool): boolean {
  const max = itemDef(current.item)?.tool?.durability ?? 0;
  return max > 0 && current.durability >= max;
}

/** The best spare tool for an activity among the inventory, to equip when one breaks. */
export function bestSpare(items: Holdings, activity: Activity): string | null {
  let best: string | null = null;
  for (const [id, count] of Object.entries(items)) {
    const tool = itemDef(id)?.tool;
    if (!tool || tool.activity !== activity || !count || count < 1) continue;
    if (!best || tool.tier > tierOf(best)) best = id;
  }
  return best;
}
