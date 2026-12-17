import type { RepliableInteraction } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { SEASON_TIER_DEFS } from "../data/seasons";
import { EconomyAccount } from "../models/EconomyAccount";
import { type Account, normalize, rollSeason } from "./accounts";
import { seasonBoard } from "./boards";
import { nextTier, seasonEnd, seasonId, tierFor } from "./seasonLogic";
import { begin } from "./session";
import { ACCENT, bar, card, coins, num, relTime, respond } from "./ui";

/**
 * /eco season: this month's tiers, your points and what each tier pays when
 * the season ends. Rewards are paid by the season rollover (accounts.ts),
 * on the person's next action or by the primary's hourly sweep.
 */

function tierName(id: string): string {
  return i18n.__(`economy.season.tier.${id}`);
}

export async function renderSeason(account: Account, guildId: string | null, nowMs = Date.now()) {
  const id = seasonId(nowMs);
  const points = account.season.id === id ? account.season.points : 0;
  const tier = tierFor(points);
  const next = nextTier(points);
  const rank = guildId ? await seasonBoard.rankOf(guildId, account.userId).catch(() => null) : null;

  const standing = [
    i18n.__mf("economy.season.standing", {
      tier: tier ? `${tier.emoji} **${tierName(tier.id)}**` : `**${i18n.__("economy.season.unranked")}**`,
      points: num(points)
    }),
    next
      ? `${bar(points - (tier?.points ?? 0), next.points - (tier?.points ?? 0))} ${i18n.__mf("economy.season.toNext", { points: num(next.points - points), tier: `${next.emoji} ${tierName(next.id)}` })}`
      : `👑 ${i18n.__("economy.season.top")}`,
    rank ? `🏆 ${i18n.__mf("economy.season.rank", { rank: rank.rank })}` : null
  ]
    .filter(Boolean)
    .join("\n");

  const ladder = SEASON_TIER_DEFS.map((def) => {
    const reached = points >= def.points ? "✅" : "▫️";
    const chests = def.reward.chests ? ` · 🎁 ${def.reward.chests}` : "";
    return `${reached} ${def.emoji} **${tierName(def.id)}** · ${num(def.points)} · ${coins(def.reward.coins)}${chests}`;
  }).join("\n");

  const last = account.season.lastId
    ? `-# ${i18n.__mf("economy.season.last", {
        season: account.season.lastId,
        tier: account.season.lastTier ? tierName(account.season.lastTier) : i18n.__("economy.season.unranked"),
        points: num(account.season.lastPoints)
      })}`
    : null;

  return card(
    ACCENT,
    `🏅 ${i18n.__mf("economy.season.title", { season: id })}`,
    `-# ${i18n.__mf("economy.season.ends", { time: relTime(seasonEnd(id)) })}`,
    standing,
    ladder,
    [`-# ${i18n.__mf("economy.season.how", { daily: mention("daily"), quests: mention("quests"), sell: mention("eco", "sell") })}`, last].filter(Boolean).join("\n")
  );
}

export async function runSeason(interaction: RepliableInteraction, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  return respond(interaction, await renderSeason(session.account, interaction.guildId), { update, notes: session.notes });
}

/**
 * Primary only, hourly: closes finished seasons on accounts nobody touched
 * since, so their rewards land and the boards stay right.
 */
export async function sweepSeasons(nowMs = Date.now(), limit = 200): Promise<number> {
  const current = seasonId(nowMs);
  const stale = await EconomyAccount.find({ "season.id": { $lt: current } }).limit(limit).lean<Account[]>().exec();
  let closed = 0;
  for (const doc of stale) {
    if (await rollSeason(normalize(doc), nowMs).catch(() => null)) closed++;
  }
  return closed;
}
