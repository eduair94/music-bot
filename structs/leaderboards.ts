/**
 * Server leaderboards from any feature module, shown by one /leaderboard
 * command (modules/community). A module that ranks members (listening XP,
 * coins, guess-the-song points…) registers a board here from its setup;
 * /leaderboard lists whatever is registered, so modules never import each
 * other to appear there.
 */

export interface LeaderboardRow {
  userId: string;
  /** The number the board ranks by (XP, coins, points…). */
  value: number;
}

export interface LeaderboardBoard {
  /** Stable id, also the /leaderboard `board` choice value ("listening", "coins"…). */
  id: string;
  /** Locale key of its name in the board picker (e.g. "economy.board.name"). */
  nameKey: string;
  /** Emoji shown before its name. */
  emoji: string;
  /** Locale key of the unit after each value (e.g. "economy.board.unit": "{value} coins"). Gets `{value}`. */
  unitKey: string;
  /** Top members of a server, best first. */
  top(guildId: string, limit: number): Promise<LeaderboardRow[]>;
  /** A member's 1-based rank and value in the server, or null when unranked. */
  rankOf(guildId: string, userId: string): Promise<{ rank: number; value: number } | null>;
}

const boards = new Map<string, LeaderboardBoard>();

export function registerLeaderboard(board: LeaderboardBoard): void {
  if (boards.has(board.id)) throw new Error(`Leaderboard "${board.id}" is already registered`);
  boards.set(board.id, board);
}

/** Registered boards, in registration order. */
export function leaderboards(): LeaderboardBoard[] {
  return [...boards.values()];
}

export function leaderboard(id: string): LeaderboardBoard | undefined {
  return boards.get(id);
}
