import mongoose, { Schema, type Model } from "mongoose";
import { ACTIVITY_GAME_MODELS, type ActivityGameModelName } from "../../../../shared/activityGames";

/**
 * The games Activity's results and per-server points, built from the same
 * definitions as the bot (shared/activityGames.ts). Untyped like the release
 * models: a typed `Model<GameResult>` makes mongoose 9's query types run the
 * type-check out of memory.
 */
function build(name: ActivityGameModelName): Model<any> {
  const existing = mongoose.models[name] as Model<any> | undefined;
  if (existing) return existing;
  const def = ACTIVITY_GAME_MODELS[name];
  const schema = new Schema(def.fields as any, { collection: def.collection, versionKey: false, timestamps: false });
  for (const index of def.indexes) schema.index(index.fields, index.options ?? {});
  return mongoose.model(name, schema);
}


export const ActivityGame = build("ActivityGame");
export const ActivityGameScore = build("ActivityGameScore");
