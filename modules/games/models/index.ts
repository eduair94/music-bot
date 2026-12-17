import { type Model, model, models, Schema } from "mongoose";
import { ACTIVITY_GAME_MODELS, type ActivityGameModelName } from "../../../shared/activityGames";

/**
 * The Activity's match results (activitygames) and per-server points
 * (activitygamescores). The dashboard writes both; the bot posts results and
 * reads the points for /leaderboard. Definitions: shared/activityGames.ts.
 *
 * Untyped models, like models/Releases.ts: a `Model<GameResult>` sends
 * mongoose 9's query types into a type-check that runs out of memory. Reads
 * name their shape with `.lean<T>()`.
 */
function build(name: ActivityGameModelName): Model<any> {
  const existing = models[name] as Model<any> | undefined;
  if (existing) return existing;
  const def = ACTIVITY_GAME_MODELS[name];
  const schema = new Schema(def.fields as any, { collection: def.collection, versionKey: false, timestamps: false });
  for (const index of def.indexes) schema.index(index.fields, index.options ?? {});
  return model(name, schema);
}

export interface GameScoreRow {
  guildId: string;
  userId: string;
  period: string;
  points: number;
  correct: number;
  games: number;
  wins: number;
  updatedAt: Date;
}

export const ActivityGame = build("ActivityGame");
export const ActivityGameScore = build("ActivityGameScore");
