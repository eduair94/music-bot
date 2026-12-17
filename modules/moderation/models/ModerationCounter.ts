import { model, models, Schema, type Model } from "mongoose";

/**
 * The last case number given in each server (`_id` = guild id). Incremented
 * with $inc in one findOneAndUpdate (services/caseLogic.ts counterUpdate), so
 * concurrent actions never share a number.
 */
export interface IModerationCounter {
  _id: string;
  seq: number;
}

const moderationCounterSchema = new Schema<IModerationCounter>(
  {
    _id: { type: String, required: true },
    seq: { type: Number, default: 0 }
  },
  { collection: "modcounters", versionKey: false }
);

export const ModerationCounter: Model<IModerationCounter> =
  (models.ModerationCounter as Model<IModerationCounter>) || model<IModerationCounter>("ModerationCounter", moderationCounterSchema);
