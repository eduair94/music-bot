import type { User } from "discord.js";
import { renderCard } from "../../../services/levels/card";
import { levelProgress, type LevelProgress, panelGenre, type Tier, tierForLevel } from "../../../services/levels/logic";
import { guildListenerCount, guildRank } from "../../../services/levels/store";
import { fetchAvatar, formatHours, formatNumber } from "../../../services/levels/view";
import { i18n } from "../../../utils/i18n";
import { WINDOW_DAYS } from "./listeningLogic";
import { serverTaste } from "./taste";

/**
 * /rank's card: the listening card (services/levels/card.ts) drawn from one
 * server only. Level and tier come from the XP earned in this server
 * (ListenerGuildXp), the lineup and genre panel from what the member heard
 * and asked for here in the last 30 days. Nothing from other servers.
 */

export interface RankCard {
  png: Buffer;
  /** Place among the server's listeners; null when the member has no XP here. */
  rank: number | null;
  /** Members with XP in this server. */
  total: number;
  xp: number;
  progress: LevelProgress;
  tier: Tier;
}

export async function buildRankCard(input: { guildId: string; serverName: string; user: User; displayName: string; now?: number }): Promise<RankCard> {
  const { guildId, user } = input;
  const [standing, total, tastes, avatar] = await Promise.all([
    guildRank(guildId, user.id),
    guildListenerCount(guildId),
    serverTaste(guildId, [user.id], input.now),
    fetchAvatar(user).catch(() => null)
  ]);
  const taste = tastes.get(user.id);
  const xp = standing?.xp ?? 0;
  const progress = levelProgress(xp);
  const tier = tierForLevel(progress.level);
  const rankText = standing ? `#${formatNumber(standing.rank)}` : "—";

  const png = await renderCard({
    name: input.displayName,
    avatar,
    progress,
    tier,
    artists: (taste?.artists ?? []).slice(0, 6).map((a) => a.name),
    panel: panelGenre(taste?.genres ?? []),
    poster: null,
    labels: {
      presents: i18n.__mf("community.rank.presents", { server: input.serverName }),
      level: i18n.__mf("levels.card.level", { level: progress.level }),
      tier: i18n.__(`levels.tier.${tier.id}`),
      progress:
        progress.needed === 0
          ? i18n.__("levels.card.maxLevel")
          : i18n.__mf("levels.card.progress", {
              into: formatNumber(progress.into),
              needed: formatNumber(progress.needed),
              left: formatNumber(progress.needed - progress.into),
              next: progress.level + 1
            }),
      lineup: i18n.__mf("community.rank.lineup", { days: WINDOW_DAYS }),
      lineupEmpty: i18n.__("community.rank.lineupEmpty"),
      stats: [
        { label: i18n.__("community.rank.statRank"), value: rankText },
        { label: i18n.__("community.rank.statHours"), value: formatHours(standing?.minutes ?? 0) },
        { label: i18n.__("community.rank.statDays"), value: formatNumber(taste?.activeDays ?? 0) },
        { label: i18n.__("levels.card.topGenre"), value: taste?.genres[0] ? i18n.__(`levels.genre.${taste.genres[0].genre}`) : "—" }
      ],
      footer: "bypassmusicbot.com"
    }
  });

  return { png, rank: standing?.rank ?? null, total, xp, progress, tier };
}
