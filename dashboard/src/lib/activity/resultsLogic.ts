/**
 * A finished match as the bot reads it (shared/activityGames.ts): the result
 * document it posts, and what each player adds to the server's ranking. Pure.
 */
import { type GameResult, type GameResultSetup, scorePeriods } from "../../../../shared/activityGames";
import { ranking, type RoomState } from "./engine";

export interface ScoreUpdate {
  userId: string;
  points: number;
  correct: number;
  wins: 0 | 1;
}

export function resultOf(state: RoomState, finishedAt: Date): GameResult | null {
  const match = state.match;
  if (state.phase !== "final" || !match) return null;
  const setup: GameResultSetup = {};
  if ("genre" in match.setup) setup.genre = match.setup.genre;
  if ("market" in match.setup) setup.market = match.setup.market;
  if ("ask" in match.setup) setup.ask = match.setup.ask;
  return {
    matchId: match.id,
    instanceId: state.instanceId,
    guildId: state.guildId,
    channelId: state.channelId,
    game: match.game,
    setup,
    rounds: match.total,
    players: ranking(state, match.scores).map((id) => ({
      userId: id,
      name: state.players[id].name,
      points: match.scores[id].points,
      correct: match.scores[id].correct,
    })),
    finishedAt,
    post: { state: "pending" },
  };
}

/** Ranking rows to add: players who scored; the top scorer gets the win when more than one played. */
export function scoreUpdates(result: GameResult): ScoreUpdate[] {
  const scored = result.players.filter((p) => p.points > 0);
  return scored.map((p, i) => ({
    userId: p.userId,
    points: p.points,
    correct: p.correct,
    wins: i === 0 && result.players.length > 1 ? 1 : 0,
  }));
}

/** Mongo bulk ops adding the updates to this month's and the all-time rows. */
export function scoreOps(guildId: string, updates: ScoreUpdate[], now: Date) {
  return updates.flatMap((u) =>
    scorePeriods(now).map((period) => ({
      updateOne: {
        filter: { guildId, period, userId: u.userId },
        update: { $inc: { points: u.points, correct: u.correct, games: 1, wins: u.wins }, $set: { updatedAt: now } },
        upsert: true,
      },
    })),
  );
}
