/**
 * Mongo layout of the Pass, as plain definitions so the bot builds the models
 * (modules/rewards/models) and the reads in shared/rewardsRead.ts, used by the
 * bot and the dashboard, name the same collections.
 */

export const REWARD_COLLECTIONS = {
  progress: "rewardprogress",
  weeks: "rewardweeks",
  accounts: "rewardaccounts"
} as const;

/** One person's counters in one period: a day ("d2026-12-28"), a week ("w2026-W53") or an event ("e:encore-2026"). */
export interface IRewardProgress {
  userId: string;
  period: string;
  listen: number;
  together: number;
  request: number;
  artists: string[];
  days: string[];
  /** Tasks done, by id. A task is paid by whoever adds it here. */
  done: string[];
  /** Weekly rows: points for the ranking of everyone. */
  points: number;
  expiresAt: Date;
}

/** One person's points in one server's week. */
export interface IRewardWeek {
  week: string;
  guildId: string;
  userId: string;
  points: number;
  expiresAt: Date;
}

/** What a person keeps for good. */
export interface IRewardAccount {
  userId: string;
  tasks: number;
  fullWeeks: number;
  together: number;
  podiums: number;
  encore: number;
  weekend: number;
  badges: { id: string; at: Date }[];
  /** Chosen card skin; null = the genre panel or the personal poster. */
  skin: string | null;
  /** The week whose podiums were last counted (the one before it). */
  settledWeek: string | null;
  /** When they last looked at their badges: later ones are marked new. */
  seenAt: Date | null;
}
