import { GuessScore } from "../models/GuessScore";
import { monthKey, type RankingUpdate } from "./guessLogic";

/**
 * Per-server guess-the-song ranking, this month and all time. Each game adds
 * its scores once, when it ends (services/guessGame.ts). Order: points,
 * then correct answers, then whoever got there first.
 */

export type GuessPeriod = "month" | "all";

export interface RankRow {
  userId: string;
  points: number;
  correct: number;
  games: number;
  wins: number;
}

export function periodKey(period: GuessPeriod, now: Date = new Date()): string {
  return period === "all" ? "all" : monthKey(now);
}

/** Add one game's scores to the month and all-time rows of each player. */
export async function recordGame(guildId: string, updates: RankingUpdate[], now: Date = new Date()): Promise<void> {
  if (!updates.length) return;
  const periods = [monthKey(now), "all"];
  const ops = updates.flatMap((u) =>
    periods.map((period) => ({
      updateOne: {
        filter: { guildId, period, userId: u.userId },
        update: { $inc: { points: u.points, correct: u.correct, games: u.games, wins: u.wins } },
        upsert: true
      }
    }))
  );
  await GuessScore.bulkWrite(ops, { ordered: false });
}

const ROW_FIELDS = { _id: 0, userId: 1, points: 1, correct: 1, games: 1, wins: 1 };

export async function topScores(guildId: string, period: GuessPeriod, limit = 10): Promise<RankRow[]> {
  return GuessScore.find({ guildId, period: periodKey(period) }, ROW_FIELDS)
    .sort({ points: -1, correct: -1, updatedAt: 1 })
    .limit(limit)
    .lean();
}

/** A player's row and position in the server's ranking, or null when they have none. */
export async function rankOf(guildId: string, period: GuessPeriod, userId: string): Promise<(RankRow & { rank: number }) | null> {
  const key = periodKey(period);
  const row = (await GuessScore.findOne({ guildId, period: key, userId }, ROW_FIELDS).lean()) as RankRow | null;
  if (!row) return null;
  const above = await GuessScore.countDocuments({
    guildId,
    period: key,
    $or: [{ points: { $gt: row.points } }, { points: row.points, correct: { $gt: row.correct } }]
  });
  return { ...row, rank: above + 1 };
}
