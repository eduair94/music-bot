import { ButtonStyle, type RepliableInteraction } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { EconomyAccount } from "../models/EconomyAccount";
import type { QuestMetric, QuestPeriod } from "../data/quests";
import { type Account, change, type LevelUp, mintIncrements, payLevelUps, pruneQuests, readAccount } from "./accounts";
import { levelUpNote } from "./notes";
import { rewardMultiplier, withMultiplier } from "./progressLogic";
import { type ClaimPlan, claimPlan, periodEnd, questIncrements, questsFor, type QuestStatus, questStatus } from "./questLogic";
import { begin, isPremiumPlayer } from "./session";
import { ACCENT, bar, button, card, coins, NO_MENTIONS, num, relTime, respond, tell, V2, WIN, withButtons } from "./ui";

/**
 * /quests: three daily and three weekly quests, one of each about
 * listening with Bypass. Progress comes from the activities and, for the
 * listening quests, from services/listening.ts.
 */

const PERIODS: QuestPeriod[] = ["daily", "weekly"];

export function statusesFor(account: Account, nowMs: number): QuestStatus[] {
  return PERIODS.flatMap((period) => questsFor(account.userId, period, nowMs).map((quest) => questStatus(quest, account.quests, account.questClaims)));
}

/** Where a metric's progress comes from, as a hint under the quest. */
const HINT: Record<QuestMetric, () => string> = {
  fish: () => mention("fish"),
  hunt: () => mention("hunt"),
  mine: () => mention("mine"),
  craft: () => mention("craft"),
  sell: () => mention("eco", "sell"),
  earn: () => mention("daily"),
  blackjack: () => mention("blackjack"),
  duel: () => mention("duel"),
  listen: () => mention("play"),
  request: () => mention("play")
};

function questLine(status: QuestStatus): string {
  const { quest, progress } = status;
  const mark = status.claimed ? "✅" : status.done ? "🎉" : "▫️";
  const title = i18n.__mf(`economy.quests.metric.${quest.metric}`, { target: num(quest.target) });
  const reward = `${coins(quest.coins)} · ✨ ${num(quest.xp)} XP`;
  return `${mark} **${title}** · ${HINT[quest.metric]()}\n-# ${bar(progress, quest.target, 8)} ${num(progress)}/${num(quest.target)} · ${reward}`;
}

export function renderQuests(account: Account, ownerId: string, premium: boolean, nowMs = Date.now()) {
  const statuses = statusesFor(account, nowMs);
  const blocks = PERIODS.map((period) => {
    const list = statuses.filter((s) => s.quest.period === period);
    return [
      `**${i18n.__(`economy.quests.${period}`)}** · ${i18n.__mf("economy.quests.resets", { time: relTime(periodEnd(period, nowMs)) })}`,
      ...list.map(questLine)
    ].join("\n");
  });
  const plan = claimPlan(statuses, account.questClaims);
  const footer = [
    `-# 🎁 ${i18n.__("economy.quests.allDone")}`,
    premium ? `-# ⭐ ${i18n.__("economy.quests.premium")}` : null
  ]
    .filter(Boolean)
    .join("\n");
  const container = card(ACCENT, `📜 ${i18n.__("economy.quests.title")}`, ...blocks, footer);
  const ready = plan.ids.length > 0;
  return withButtons(container, [
    button(
      `economy:qclaim:${ownerId}`,
      ready ? i18n.__mf("economy.quests.claim", { coins: num(withMultiplier(plan.coins, rewardMultiplier(premium))) }) : i18n.__("economy.quests.nothing"),
      ready ? ButtonStyle.Success : ButtonStyle.Secondary,
      "🎁",
      !ready
    )
  ]);
}

export type ClaimResult = { ok: true; plan: ClaimPlan; coins: number; levelUps: LevelUp[] } | { ok: false; reason: "nothing" | "busy" };

/**
 * Claims everything ready in one update, conditioned on none of the claim
 * ids being recorded yet: a double click claims once.
 */
export async function claimQuests(account: Account, premium: boolean, nowMs = Date.now()): Promise<ClaimResult> {
  const plan = claimPlan(statusesFor(account, nowMs), account.questClaims);
  if (!plan.ids.length) return { ok: false, reason: "nothing" };
  const paid = withMultiplier(plan.coins, rewardMultiplier(premium));
  const after = await change(
    {
      userId: account.userId,
      wallet: paid,
      ...(plan.chests ? { items: { chest: plan.chests } } : {}),
      inc: { xp: plan.xp, ...mintIncrements(paid, nowMs) },
      where: { questClaims: { $nin: plan.ids } }
    },
    { push: { questClaims: { $each: plan.ids } } }
  );
  if (!after) return { ok: false, reason: "busy" };
  const levelUps = await payLevelUps(account.userId, after.xp - plan.xp, after.xp);
  return { ok: true, plan, coins: paid, levelUps };
}

export async function runQuests(interaction: RepliableInteraction, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const now = Date.now();
  await pruneQuests(session.account, now).catch(() => undefined);
  const premium = await isPremiumPlayer(interaction.user.id, interaction.guildId);
  return respond(interaction, renderQuests(session.account, interaction.user.id, premium, now), { update, notes: session.notes });
}

export async function runClaim(interaction: RepliableInteraction): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const premium = await isPremiumPlayer(interaction.user.id, interaction.guildId);
  const result = await claimQuests(session.account, premium);
  if (!result.ok) return tell(interaction, result.reason === "nothing" ? `📜 ${i18n.__("economy.quests.nothing")}` : `⚠️ ${i18n.__("economy.busy")}`);
  const lines = [i18n.__mf("economy.quests.claimed", { coins: coins(result.coins), xp: num(result.plan.xp) })];
  if (result.plan.chests) lines.push(`🎁 ${i18n.__mf("economy.quests.chests", { count: result.plan.chests, command: mention("eco", "use") })}`);
  for (const up of result.levelUps) lines.push(levelUpNote(up));
  const fresh = (await readAccount(interaction.user.id)) ?? session.account;
  // The quest card redraws with the claims ticked; the reward shows below it.
  if (interaction.isMessageComponent()) {
    await respond(interaction, renderQuests(fresh, interaction.user.id, premium), { update: true });
    return interaction.followUp({ components: [card(WIN, `🎁 ${i18n.__("economy.quests.title")}`, lines.join("\n"))], flags: V2, allowedMentions: NO_MENTIONS });
  }
  return respond(interaction, card(WIN, `🎁 ${i18n.__("economy.quests.title")}`, lines.join("\n")), { notes: session.notes });
}

/** Adds progress to the listening quests (services/listening.ts). Accounts that do not exist are left alone. */
export async function recordListening(userId: string, metric: "listen" | "request", amount: number, nowMs = Date.now()): Promise<void> {
  await EconomyAccount.updateOne({ userId }, { $inc: questIncrements(metric, amount, nowMs) }).exec();
}
