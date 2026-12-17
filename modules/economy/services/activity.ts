import { ButtonStyle, type RepliableInteraction } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { type Activity, itemDef, toolId } from "../data/items";
import { ACTIVITY_CONFIG } from "../data/loot";
import { type Account, change, payLevelUps, readAccount, replaceBrokenTool } from "./accounts";
import { type CatchResult, rollCatch } from "./lootLogic";
import { cooldownLeft } from "./progressLogic";
import { questIncrements } from "./questLogic";
import { liveRng } from "./rng";
import { begin } from "./session";
import { ACCENT, ACTIVITY_EMOJI, bar, button, card, coins, itemLabel, num, rarityLabel, relTime, respond, tell, withButtons } from "./ui";
import { levelUpNote } from "./notes";

/**
 * /fish, /hunt and /mine: one roll, stored in one atomic update that also
 * starts the cooldown (so a double click catches once), wears the tool and
 * spends a luck or bait charge.
 */

export interface ActivityOutcome {
  result: CatchResult;
  after: Account;
  /** The tool that broke on this use, and what replaced it. */
  broke: { tool: string; replacement: string | null } | null;
  levelUps: Array<{ level: number; coins: number }>;
  /** First of its kind in the collection. */
  newEntry: boolean;
  usedLuck: boolean;
  usedBait: boolean;
}

export type ActivityRefusal = { reason: "cooldown"; readyAt: number } | { reason: "busy" };

/** Do the activity for an account read just before. */
export async function performActivity(account: Account, activity: Activity, nowMs = Date.now()): Promise<ActivityOutcome | ActivityRefusal> {
  const left = cooldownLeft(account.cooldowns[activity], nowMs);
  if (left > 0) return { reason: "cooldown", readyAt: nowMs + left };

  const slot = account.tools[activity];
  const tier = slot ? (itemDef(slot.item)?.tool?.tier ?? 0) : 0;
  const usedLuck = account.effects.luck > 0;
  const usedBait = activity === "fish" && account.effects.bait > 0;
  const result = rollCatch(activity, { tier, luck: usedLuck, bait: usedBait }, liveRng);

  const items: Record<string, number> = {};
  for (const drop of result.materials) items[drop.itemId] = (items[drop.itemId] ?? 0) + drop.quantity;
  const inc: Record<string, number> = { xp: result.xp, [`stats.${activity}`]: 1, ...questIncrements(activity, 1, nowMs) };
  if (result.kind === "catch") {
    items[result.itemId] = (items[result.itemId] ?? 0) + result.quantity;
    if (itemDef(result.itemId)?.kind === "catch") inc[`caught.${result.itemId}`] = result.quantity;
  }
  const where: Record<string, unknown> = {
    $or: [{ [`cooldowns.${activity}`]: { $exists: false } }, { [`cooldowns.${activity}`]: { $lte: new Date(nowMs) } }]
  };
  if (slot) {
    inc[`tools.${activity}.durability`] = -1;
    where[`tools.${activity}.item`] = slot.item;
    where[`tools.${activity}.durability`] = { $gte: 1 };
  }
  if (usedLuck) {
    inc["effects.luck"] = -1;
    where["effects.luck"] = { $gte: 1 };
  }
  if (usedBait) {
    inc["effects.bait"] = -1;
    where["effects.bait"] = { $gte: 1 };
  }

  const after = await change({
    userId: account.userId,
    items,
    inc,
    where,
    set: { [`cooldowns.${activity}`]: new Date(nowMs + ACTIVITY_CONFIG[activity].cooldownMs) }
  });
  if (!after) {
    // Most often a second click that lost the race: say when it opens again.
    const fresh = await readAccount(account.userId);
    const wait = fresh ? cooldownLeft(fresh.cooldowns[activity], nowMs) : 0;
    return wait > 0 ? { reason: "cooldown", readyAt: nowMs + wait } : { reason: "busy" };
  }

  let broke: ActivityOutcome["broke"] = null;
  const slotAfter = after.tools[activity];
  if (slot && slotAfter && slotAfter.durability <= 0) broke = { tool: slot.item, replacement: await replaceBrokenTool(after, activity) };
  const levelUps = await payLevelUps(account.userId, after.xp - result.xp, after.xp);
  const newEntry = result.kind === "catch" && inc[`caught.${result.itemId}`] !== undefined && (after.caught[result.itemId] ?? 0) === result.quantity;
  return { result, after, broke, levelUps, newEntry, usedLuck, usedBait };
}

function toolLine(activity: Activity, outcome: ActivityOutcome): string {
  if (outcome.broke) {
    const broken = itemLabel(outcome.broke.tool);
    return outcome.broke.replacement
      ? `💥 ${i18n.__mf("economy.activity.brokeReplaced", { tool: broken, next: itemLabel(outcome.broke.replacement) })}`
      : `💥 ${i18n.__mf("economy.activity.broke", { tool: broken, shop: mention("eco", "shop"), craft: mention("craft") })}`;
  }
  const slot = outcome.after.tools[activity];
  if (!slot) {
    return `-# ${i18n.__mf("economy.activity.noTool", { tool: itemLabel(toolId(activity, 1)), shop: mention("eco", "shop"), craft: mention("craft") })}`;
  }
  const max = itemDef(slot.item)?.tool?.durability ?? slot.durability;
  return `-# ${itemLabel(slot.item)} ${bar(slot.durability, max, 8)} ${num(slot.durability)}/${num(max)}`;
}

function effectsLine(outcome: ActivityOutcome): string | null {
  const parts: string[] = [];
  if (outcome.usedLuck) parts.push(`🍀 ${i18n.__mf("economy.activity.luckLeft", { count: outcome.after.effects.luck })}`);
  if (outcome.usedBait) parts.push(`🪱 ${i18n.__mf("economy.activity.baitLeft", { count: outcome.after.effects.bait })}`);
  return parts.length ? `-# ${parts.join(" · ")}` : null;
}

export function renderActivity(activity: Activity, outcome: ActivityOutcome, ownerId: string) {
  const { result } = outcome;
  const lines: string[] = [];
  if (result.kind === "miss") {
    lines.push(i18n.__(`economy.activity.${activity}.miss`));
  } else {
    const def = itemDef(result.itemId);
    if (def?.kind === "junk") {
      lines.push(i18n.__mf("economy.activity.junk", { item: `**${itemLabel(result.itemId)}**` }));
    } else {
      lines.push(i18n.__mf(`economy.activity.${activity}.caught`, { item: `**${itemLabel(result.itemId, result.quantity)}**` }));
      lines.push(`${rarityLabel(result.rarity)} · ${i18n.__mf("economy.activity.worth", { coins: coins((def?.value ?? 0) * result.quantity) })}`);
    }
  }
  const extras: string[] = [];
  if (result.materials.length) extras.push(`➕ ${result.materials.map((m) => itemLabel(m.itemId, m.quantity)).join(" · ")}`);
  extras.push(`✨ ${i18n.__mf("economy.activity.xp", { xp: result.xp })}`);
  if (outcome.newEntry) extras.push(`📖 ${i18n.__("economy.activity.newEntry")}`);
  for (const up of outcome.levelUps) extras.push(levelUpNote(up));

  const readyAt = outcome.after.cooldowns[activity];
  const footer = [toolLine(activity, outcome), effectsLine(outcome), readyAt ? `-# ⏳ ${i18n.__mf("economy.activity.nextAt", { time: relTime(new Date(readyAt).getTime()) })}` : null]
    .filter(Boolean)
    .join("\n");

  const container = card(ACCENT, `${ACTIVITY_EMOJI[activity]} ${i18n.__(`economy.activity.${activity}.title`)}`, lines.join("\n"), extras.join("\n"), footer);
  const buttons = [button(`economy:act:${activity}:${ownerId}`, i18n.__(`economy.activity.${activity}.again`), ButtonStyle.Primary, ACTIVITY_EMOJI[activity])];
  if (result.kind === "catch") {
    const value = (itemDef(result.itemId)?.value ?? 0) * result.quantity;
    buttons.push(button(`economy:sell:${result.itemId}:${result.quantity}:${ownerId}`, i18n.__mf("economy.activity.sell", { coins: num(value) }), ButtonStyle.Success, "🪙"));
  }
  buttons.push(button(`economy:view:inventory:${ownerId}`, i18n.__("economy.nav.inventory"), ButtonStyle.Secondary, "🎒"));
  return withButtons(container, buttons);
}

/** The command (or its "again" button). `update`: redraw the card the button was on. */
export async function runActivity(interaction: RepliableInteraction, activity: Activity, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const outcome = await performActivity(session.account, activity);
  if ("reason" in outcome) {
    if (outcome.reason === "cooldown") {
      return tell(interaction, `⏳ ${i18n.__mf(`economy.activity.${activity}.cooldown`, { time: relTime(outcome.readyAt) })}`);
    }
    return tell(interaction, `⚠️ ${i18n.__("economy.busy")}`);
  }
  return respond(interaction, renderActivity(activity, outcome, interaction.user.id), { update, notes: session.notes });
}
