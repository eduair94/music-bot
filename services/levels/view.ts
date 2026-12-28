import type { User } from "discord.js";
import { utcDay } from "../../shared/usage";
import { currentLocale, DISCORD_LOCALES, i18n } from "../../utils/i18n";
import { withTimeout } from "../growth/logic";
import { cardAwards } from "./awards";
import { renderCard } from "./card";
import { genresFor } from "./genres";
import {
  type GenrePanel,
  genreMinutes,
  levelProgress,
  liveStreak,
  type LevelProgress,
  nextTier,
  panelGenre,
  type Tier,
  tierForLevel
} from "./logic";
import { readPoster } from "./poster";
import { readProfile, statsOf } from "./store";
import type { IListenerProfile } from "../../models/ListenerProfile";

/**
 * Builds what /user shows: the card PNG and the facts the reply text needs.
 * Labels come from the current locale (the command's).
 */

const AVATAR_TIMEOUT_MS = 4_000;

function numberLocale(): string {
  return DISCORD_LOCALES[currentLocale()]?.[0] ?? "en-US";
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: 0 }).format(n);
}

/** Hours listened: one decimal under 10 h, whole hours above. */
export function formatHours(minutes: number): string {
  const hours = minutes / 60;
  return new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: hours < 10 ? 1 : 0 }).format(hours);
}

/** The person's avatar as PNG bytes, or null when Discord is slow or down (the card draws without it). */
export async function fetchAvatar(user: User): Promise<Buffer | null> {
  const url = user.displayAvatarURL({ extension: "png", size: 256, forceStatic: true });
  const res = await withTimeout(fetch(url).catch(() => null), AVATAR_TIMEOUT_MS, null);
  if (!res?.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

export interface ListenerCard {
  png: Buffer;
  profile: IListenerProfile | null;
  progress: LevelProgress;
  tier: Tier;
  next: Tier | null;
  /** Streak still alive today (0 when it lapsed). */
  streak: number;
  /** Listened today already (the streak is safe). */
  listenedToday: boolean;
  /** Top genres, biggest first (for the poster prompt). */
  genres: GenrePanel[];
}

export async function buildListenerCard(user: User, displayName: string): Promise<ListenerCard> {
  const today = utcDay(Date.now());
  const profile = await readProfile(user.id);
  const stats = statsOf(profile, today);
  const progress = levelProgress(stats.xp);
  const tier = tierForLevel(progress.level);
  const streak = liveStreak(stats, today);

  const [genreMap, poster, avatar, awards] = await Promise.all([
    genresFor(stats.artists).catch(() => new Map()),
    profile?.posterAt ? readPoster(user.id).catch(() => null) : Promise.resolve(null),
    fetchAvatar(user).catch(() => null),
    cardAwards(user.id).catch(() => null)
  ]);
  const byGenre = genreMinutes(stats.artists, (key) => genreMap.get(key));
  const panel = panelGenre(byGenre);

  const statsRow = [
    { label: i18n.__("levels.card.hours"), value: formatHours(stats.minutes) },
    { label: i18n.__("levels.card.songs"), value: formatNumber(stats.songs) },
    { label: i18n.__("levels.card.streak"), value: formatNumber(streak) },
    { label: i18n.__("levels.card.topGenre"), value: byGenre[0] ? i18n.__(`levels.genre.${byGenre[0].genre}`) : "—" }
  ];
  const progressText =
    progress.needed === 0
      ? i18n.__("levels.card.maxLevel")
      : i18n.__mf("levels.card.progress", {
          into: formatNumber(progress.into),
          needed: formatNumber(progress.needed),
          left: formatNumber(progress.needed - progress.into),
          next: progress.level + 1
        });

  const png = await renderCard({
    name: displayName,
    avatar,
    progress,
    tier,
    artists: stats.artists.slice(0, 6).map((a) => a.name),
    panel,
    poster,
    skin: awards?.skin,
    badges: awards?.badges,
    crew: profile?.crewSince ? i18n.__("levels.card.crew") : null,
    labels: {
      presents: i18n.__("levels.card.presents"),
      level: i18n.__mf("levels.card.level", { level: progress.level }),
      tier: i18n.__(`levels.tier.${tier.id}`),
      progress: progressText,
      lineup: i18n.__("levels.card.lineup"),
      lineupEmpty: i18n.__("levels.card.lineupEmpty"),
      stats: statsRow,
      footer: "bypassmusicbot.com"
    }
  });

  return {
    png,
    profile,
    progress,
    tier,
    next: nextTier(progress.level),
    streak,
    listenedToday: stats.lastListenDay === today,
    genres: byGenre.map((g) => g.genre)
  };
}

