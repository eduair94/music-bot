import type { AutocompleteInteraction } from "discord.js";
import { i18n } from "../../../utils/i18n";
import { compareItems, ITEMS, itemDef, type ItemDef } from "../data/items";
import { RECIPES } from "../data/recipes";
import { SHOP, VAULT_ENTRY } from "../data/shop";
import { readAccount } from "./accounts";
import { maxCrafts } from "./craftLogic";
import { bulkValue } from "./profile";
import { SELL_ALL_CATCHES } from "./shop";
import { itemName, num } from "./ui";

/** Autocomplete for item options: what the person holds, the shop, the recipes. */

type Choice = { name: string; value: string };
const MAX = 25;

function matches(query: string, ...texts: string[]): boolean {
  const q = query.trim().toLowerCase();
  return !q || texts.some((t) => t.toLowerCase().includes(q));
}

function choice(def: ItemDef, suffix = ""): Choice {
  return { name: `${itemName(def.id)}${suffix}`.slice(0, 100), value: def.id };
}

async function respond(interaction: AutocompleteInteraction, choices: Choice[]): Promise<void> {
  await interaction.respond(choices.slice(0, MAX));
}

/** Items the person holds, filtered (`use`: consumables and tools; `sell`/`list`: anything with a value). */
export async function ownedItems(interaction: AutocompleteInteraction, mode: "use" | "sell" | "list", query: string): Promise<void> {
  const account = await readAccount(interaction.user.id);
  const held = Object.entries(account?.items ?? {})
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ def: itemDef(id), count }))
    .filter((x): x is { def: ItemDef; count: number } => Boolean(x.def))
    .filter(({ def }) => (mode === "use" ? def.kind === "consumable" || def.kind === "tool" : def.value > 0))
    .filter(({ def }) => matches(query, itemName(def.id), def.id))
    .sort((a, b) => compareItems(a.def, b.def));
  const choices: Choice[] = [];
  if (mode === "sell" && account && matches(query, i18n.__("economy.sell.allCatches"))) {
    const value = bulkValue(account);
    if (value > 0) choices.push({ name: i18n.__mf("economy.sell.allChoice", { coins: num(value) }).slice(0, 100), value: SELL_ALL_CATCHES });
  }
  for (const { def, count } of held) {
    const worth = mode === "use" ? "" : ` · 🪙 ${num(def.value)}`;
    choices.push(choice(def, ` ×${num(count)}${worth}`));
  }
  return respond(interaction, choices);
}

export async function shopItems(interaction: AutocompleteInteraction, query: string): Promise<void> {
  const choices = SHOP.filter((entry) => {
    const name = entry.id === VAULT_ENTRY ? i18n.__("economy.shop.vault") : itemName(entry.id);
    return matches(query, name, entry.id);
  }).map((entry) =>
    entry.id === VAULT_ENTRY
      ? { name: i18n.__("economy.shop.vault").slice(0, 100), value: VAULT_ENTRY }
      : { name: `${itemName(entry.id)} · 🪙 ${num(entry.price)}`.slice(0, 100), value: entry.id }
  );
  return respond(interaction, choices);
}

/** Any item that can be traded, for the market filter. */
export async function tradableItems(interaction: AutocompleteInteraction, query: string): Promise<void> {
  const choices = [...ITEMS.values()]
    .filter((def) => def.value > 0 && matches(query, itemName(def.id), def.id))
    .sort(compareItems)
    .map((def) => choice(def));
  return respond(interaction, choices);
}

/** Recipes, the ones the person can make now first. */
export async function recipeItems(interaction: AutocompleteInteraction, query: string): Promise<void> {
  const account = await readAccount(interaction.user.id);
  const rows = RECIPES.map((recipe) => ({ recipe, ready: account ? maxCrafts(recipe, account.items, account.wallet) : 0 }))
    .filter(({ recipe }) => matches(query, itemName(recipe.output), recipe.output))
    .sort((a, b) => Number(b.ready > 0) - Number(a.ready > 0));
  return respond(
    interaction,
    rows.map(({ recipe, ready }) => ({ name: `${ready > 0 ? "✅ " : ""}${itemName(recipe.output)}`.slice(0, 100), value: recipe.output }))
  );
}

