import { SEASON_TIER_DEFS, type SeasonTierDef } from "../data/seasons";

/**
 * Pure season rules: which season a moment is in, when it ends, the tier a
 * score reaches and what it pays. Seasons are calendar months in UTC and
 * their ids ("2026-12") sort as strings.
 */

export function seasonId(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 7);
}

/** First moment after the season (the next month, 00:00 UTC). */
export function seasonEnd(id: string): number {
  const [year, month] = id.split("-").map(Number);
  return Date.UTC(year, month, 1);
}

export function seasonStart(id: string): number {
  const [year, month] = id.split("-").map(Number);
  return Date.UTC(year, month - 1, 1);
}

/** The highest tier `points` reaches, or null below the first. */
export function tierFor(points: number): SeasonTierDef | null {
  let reached: SeasonTierDef | null = null;
  for (const tier of SEASON_TIER_DEFS) if (points >= tier.points) reached = tier;
  return reached;
}

export function nextTier(points: number): SeasonTierDef | null {
  return SEASON_TIER_DEFS.find((tier) => points < tier.points) ?? null;
}

export interface SeasonState {
  id: string | null;
  points: number;
}

export interface Rollover {
  /** The season that ended. */
  ended: string;
  points: number;
  tier: SeasonTierDef | null;
  reward: { coins: number; chests: number };
}

/**
 * What happens when an account last scored in an older season: that season
 * closes with its tier's reward, and the account starts the current one at 0.
 * Null when the account is already in the current season.
 */
export function rolloverFor(state: SeasonState, nowMs: number): Rollover | null {
  const current = seasonId(nowMs);
  if (!state.id || state.id >= current) return null;
  const tier = tierFor(state.points);
  return { ended: state.id, points: state.points, tier, reward: tier ? { ...tier.reward } : { coins: 0, chests: 0 } };
}
