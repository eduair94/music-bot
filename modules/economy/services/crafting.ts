import { ButtonStyle, type RepliableInteraction, StringSelectMenuBuilder } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { ACTIVITIES, itemDef } from "../data/items";
import { RECIPES, type Recipe, recipeFor } from "../data/recipes";
import { type Account, autoEquip, change, type LevelUp, payLevelUps } from "./accounts";
import { maxCrafts, shortfall, type Shortfall } from "./craftLogic";
import { levelUpNote } from "./notes";
import { questIncrements } from "./questLogic";
import { begin } from "./session";
import { ACCENT, ACTIVITY_EMOJI, button, card, coins, itemLabel, itemName, num, respond, tell, WIN, withButtons } from "./ui";

/** /craft: the recipe book and making things from catches and materials. */

export const MAX_CRAFT_TIMES = 20;

/** XP for one craft: tools by tier, supplies a little. */
export function craftXp(recipe: Recipe): number {
  const tier = itemDef(recipe.output)?.tool?.tier;
  return tier ? 15 * tier : 8;
}

export type CraftResult =
  | { ok: true; output: string; made: number; coins: number; equipped: boolean; levelUps: LevelUp[] }
  | { ok: false; reason: "unknown" | "times" | "busy" }
  | { ok: false; reason: "missing"; missing: Shortfall[] }
  | { ok: false; reason: "funds"; coins: number };

export async function craft(account: Account, output: string, times: number, nowMs = Date.now()): Promise<CraftResult> {
  const recipe = recipeFor(output);
  if (!recipe) return { ok: false, reason: "unknown" };
  if (!Number.isInteger(times) || times < 1 || times > MAX_CRAFT_TIMES) return { ok: false, reason: "times" };
  const missing = shortfall(recipe, account.items, times);
  if (missing.length) return { ok: false, reason: "missing", missing };
  const cost = recipe.coins * times;
  if (account.wallet < cost) return { ok: false, reason: "funds", coins: cost };

  const items: Record<string, number> = {};
  for (const input of recipe.inputs) items[input.item] = (items[input.item] ?? 0) - input.quantity * times;
  items[recipe.output] = (items[recipe.output] ?? 0) + recipe.yields * times;
  const xp = craftXp(recipe) * times;
  const after = await change({
    userId: account.userId,
    wallet: -cost,
    items,
    inc: { xp, "stats.crafted": times, ...questIncrements("craft", times, nowMs) }
  });
  if (!after) return { ok: false, reason: "busy" };
  const equipped = itemDef(recipe.output)?.tool ? await autoEquip(account.userId, recipe.output) : false;
  const levelUps = await payLevelUps(account.userId, after.xp - xp, after.xp);
  return { ok: true, output: recipe.output, made: recipe.yields * times, coins: cost, equipped, levelUps };
}

function ingredientText(recipe: Recipe, account: Account): string {
  const parts = recipe.inputs.map((input) => {
    const have = account.items[input.item] ?? 0;
    return `${itemDef(input.item)?.emoji ?? "📦"} ${num(Math.min(have, input.quantity))}/${num(input.quantity)}`;
  });
  if (recipe.coins) parts.push(`🪙 ${num(recipe.coins)}`);
  return parts.join(" · ");
}

function recipeLine(recipe: Recipe, account: Account): string {
  const ready = maxCrafts(recipe, account.items, account.wallet) > 0;
  const yields = recipe.yields > 1 ? ` ×${recipe.yields}` : "";
  return `${ready ? "✅" : "▫️"} **${itemLabel(recipe.output)}**${yields}\n-# ${ingredientText(recipe, account)}`;
}

/** The recipe book, with a menu of what can be made now. */
export function renderRecipes(account: Account, ownerId: string) {
  const blocks = ACTIVITIES.map((activity) =>
    [
      `${ACTIVITY_EMOJI[activity]} **${i18n.__(`economy.craft.group.${activity}`)}**`,
      ...RECIPES.filter((r) => itemDef(r.output)?.tool?.activity === activity).map((r) => recipeLine(r, account))
    ].join("\n")
  );
  blocks.push([`🧪 **${i18n.__("economy.craft.group.supplies")}**`, ...RECIPES.filter((r) => !itemDef(r.output)?.tool).map((r) => recipeLine(r, account))].join("\n"));

  const container = card(ACCENT, `🔨 ${i18n.__("economy.craft.title")}`, i18n.__mf("economy.craft.intro", { command: mention("craft") }), ...blocks);
  const ready = RECIPES.filter((r) => maxCrafts(r, account.items, account.wallet) > 0).slice(0, 25);
  if (ready.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`economy:craft:${ownerId}`)
      .setPlaceholder(i18n.__("economy.craft.pick"))
      .addOptions(
        ready.map((r) => ({
          label: itemName(r.output).slice(0, 100),
          value: r.output,
          emoji: itemDef(r.output)?.emoji,
          description: r.coins ? i18n.__mf("economy.craft.costs", { coins: num(r.coins) }).slice(0, 100) : undefined
        }))
      );
    container.addActionRowComponents((row) => row.setComponents(menu));
  }
  return container;
}

export function craftRefusal(result: Exclude<CraftResult, { ok: true }>): string {
  switch (result.reason) {
    case "missing":
      return `🧺 ${i18n.__mf("economy.craft.missing", {
        items: result.missing.map((m) => `${itemLabel(m.item)} ${num(m.have)}/${num(m.need)}`).join(", ")
      })}`;
    case "funds":
      return `🪙 ${i18n.__mf("economy.craft.funds", { coins: coins(result.coins) })}`;
    case "times":
      return `❌ ${i18n.__mf("economy.craft.times", { max: MAX_CRAFT_TIMES })}`;
    case "unknown":
      return `❌ ${i18n.__mf("economy.craft.unknown", { command: mention("craft") })}`;
    default:
      return `⚠️ ${i18n.__("economy.busy")}`;
  }
}

function renderCrafted(result: Extract<CraftResult, { ok: true }>, ownerId: string) {
  const lines = [i18n.__mf("economy.craft.done", { item: `**${itemLabel(result.output, result.made)}**` })];
  if (result.coins) lines.push(`-# ${i18n.__mf("economy.craft.paid", { coins: coins(result.coins) })}`);
  if (result.equipped) lines.push(`🧰 ${i18n.__mf("economy.craft.equipped", { item: itemLabel(result.output) })}`);
  for (const up of result.levelUps) lines.push(levelUpNote(up));
  return withButtons(card(WIN, `🔨 ${i18n.__("economy.craft.title")}`, lines.join("\n")), [
    button(`economy:view:recipes:${ownerId}`, i18n.__("economy.nav.recipes"), ButtonStyle.Secondary, "📜")
  ]);
}

/** /craft [item] [amount], the recipe menu, and the recipe book button (update: redraw that card). */
export async function runCraft(interaction: RepliableInteraction, output: string | null, times = 1, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  if (!output) return respond(interaction, renderRecipes(session.account, interaction.user.id), { update, notes: session.notes });
  const result = await craft(session.account, output, times);
  if (!result.ok) return tell(interaction, craftRefusal(result));
  return respond(interaction, renderCrafted(result, interaction.user.id), { notes: session.notes });
}
