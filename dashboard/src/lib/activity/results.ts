import "server-only";
import { GAME_RESULTS_CHANNEL } from "../../../../shared/activityGames";
import { ActivityGame, ActivityGameScore } from "../models/ActivityGames";
import { connectToDatabase } from "../mongodb";
import { getRedis } from "../redis";
import type { RoomState } from "./engine";
import { resultOf, scoreOps, scoreUpdates } from "./resultsLogic";

/**
 * Store a finished match once (the upsert is keyed by match id): the result document (the bot posts its card),
 * the players' points on the server's "games" board, then a nudge on
 * GAME_RESULTS_CHANNEL so the card goes out at once (the bot's sweep catches
 * a missed nudge). Activities in DMs are not recorded: there is no server.
 * Never throws: the final screen does not depend on it.
 */
export async function recordMatch(state: RoomState, now = new Date()): Promise<void> {
  const result = resultOf(state, now);
  if (!result?.guildId) return;
  try {
    await connectToDatabase();
    const write = await ActivityGame.updateOne({ matchId: result.matchId }, { $setOnInsert: result }, { upsert: true });
    if (!write.upsertedCount) return;
    const ops = scoreOps(result.guildId, scoreUpdates(result), now);
    if (ops.length) await ActivityGameScore.bulkWrite(ops, { ordered: false });
    await getRedis()?.publish(GAME_RESULTS_CHANNEL, JSON.stringify({ id: result.matchId }));
  } catch (error) {
    console.error(`[activity] Recording match ${result.matchId} failed:`, (error as Error)?.message ?? error);
  }
}
