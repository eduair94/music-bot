/**
 * Seasons: one per calendar month (UTC). Season points are the coins a
 * person earns from play in the season (daily, quests, selling catches):
 * never coins moved between players (market, duels, robbing) or won at
 * blackjack, so a second account or a lucky streak cannot buy a tier.
 * At the end, each tier pays its reward once (services/seasonLogic.ts).
 */

export const SEASON_TIERS = ["bronze", "silver", "gold", "platinum", "diamond", "legend"] as const;
export type SeasonTier = (typeof SEASON_TIERS)[number];

export interface SeasonTierDef {
  id: SeasonTier;
  emoji: string;
  /** Season points needed. */
  points: number;
  reward: { coins: number; chests: number };
}

export const SEASON_TIER_DEFS: readonly SeasonTierDef[] = [
  { id: "bronze", emoji: "🥉", points: 1_000, reward: { coins: 250, chests: 0 } },
  { id: "silver", emoji: "🥈", points: 5_000, reward: { coins: 750, chests: 1 } },
  { id: "gold", emoji: "🥇", points: 15_000, reward: { coins: 2_000, chests: 2 } },
  { id: "platinum", emoji: "💠", points: 40_000, reward: { coins: 5_000, chests: 3 } },
  { id: "diamond", emoji: "💎", points: 80_000, reward: { coins: 10_000, chests: 4 } },
  { id: "legend", emoji: "👑", points: 150_000, reward: { coins: 20_000, chests: 6 } }
];
