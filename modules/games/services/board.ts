import { leaderboard, type LeaderboardBoard, registerLeaderboard } from "../../../structs/leaderboards";
import { ActivityGameScore, type GameScoreRow } from "../models";

/**
 * The "games" board of /leaderboard: all-time points from the Activity's
 * games in this server (activitygamescores, written by the dashboard when a
 * match ends). Order: points, then correct answers, then who got there first.
 */
const PERIOD = "all";

export const gamesBoard: LeaderboardBoard = {
  id: "games",
  nameKey: "games.board.name",
  emoji: "🎮",
  unitKey: "games.board.unit",
  async top(guildId, limit) {
    const rows = await ActivityGameScore.find({ guildId, period: PERIOD }, { _id: 0, userId: 1, points: 1 })
      .sort({ points: -1, correct: -1, updatedAt: 1 })
      .limit(limit)
      .lean<Pick<GameScoreRow, "userId" | "points">[]>();
    return rows.map((row) => ({ userId: row.userId, value: row.points }));
  },
  async rankOf(guildId, userId) {
    const row = await ActivityGameScore.findOne(
      { guildId, period: PERIOD, userId },
      { _id: 0, points: 1, correct: 1 }
    ).lean<Pick<GameScoreRow, "points" | "correct">>();
    if (!row) return null;
    const above = await ActivityGameScore.countDocuments({
      guildId,
      period: PERIOD,
      $or: [{ points: { $gt: row.points } }, { points: row.points, correct: { $gt: row.correct } }]
    });
    return { rank: above + 1, value: row.points };
  }
};

/** Register the board once per process (setup may run again in tests). */
export function registerGamesBoard(): void {
  if (!leaderboard(gamesBoard.id)) registerLeaderboard(gamesBoard);
}
