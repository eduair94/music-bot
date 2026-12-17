import { rankOf as guessRankOf, topScores } from "../../../services/guessRanking";
import { guildLeaderboard, guildRank } from "../../../services/levels/store";
import { leaderboard, registerLeaderboard, type LeaderboardBoard } from "../../../structs/leaderboards";
import { DEFAULT_BOARD } from "./leaderboardLogic";

/**
 * The two boards this module brings to /leaderboard: listening XP earned in
 * the server (services/levels) and guess-the-song points (services/guessRanking,
 * all time). Other modules register their own the same way.
 */

export const COMMUNITY_BOARDS: LeaderboardBoard[] = [
  {
    id: DEFAULT_BOARD,
    nameKey: "community.board.listening.name",
    emoji: "🎧",
    unitKey: "community.board.listening.unit",
    async top(guildId, limit) {
      return (await guildLeaderboard(guildId, limit)).map((row) => ({ userId: row.userId, value: row.xp }));
    },
    async rankOf(guildId, userId) {
      const row = await guildRank(guildId, userId);
      return row ? { rank: row.rank, value: row.xp } : null;
    }
  },
  {
    id: "guess",
    nameKey: "community.board.guess.name",
    emoji: "🎮",
    unitKey: "community.board.guess.unit",
    async top(guildId, limit) {
      return (await topScores(guildId, "all", limit)).map((row) => ({ userId: row.userId, value: row.points }));
    },
    async rankOf(guildId, userId) {
      const row = await guessRankOf(guildId, "all", userId);
      return row ? { rank: row.rank, value: row.points } : null;
    }
  }
];

/** Registers the boards once per process (a second setup, as in tests, changes nothing). */
export function registerCommunityBoards(): void {
  for (const board of COMMUNITY_BOARDS) if (!leaderboard(board.id)) registerLeaderboard(board);
}
