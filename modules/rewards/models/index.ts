import { type Model, model, models, Schema } from "mongoose";
import { type IRewardAccount, type IRewardProgress, type IRewardWeek, REWARD_COLLECTIONS } from "../../../shared/rewardModels";

/** The Pass's collections; what each field means is in shared/rewardModels.ts. */

const count = { type: Number, default: 0 };

const progressSchema = new Schema<IRewardProgress>(
  {
    userId: { type: String, required: true },
    period: { type: String, required: true },
    listen: count,
    together: count,
    request: count,
    artists: { type: [String], default: [] },
    days: { type: [String], default: [] },
    done: { type: [String], default: [] },
    points: count,
    expiresAt: { type: Date, required: true }
  },
  { collection: REWARD_COLLECTIONS.progress, versionKey: false }
);
progressSchema.index({ userId: 1, period: 1 }, { unique: true });
progressSchema.index({ period: 1, points: -1 });
progressSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const weekSchema = new Schema<IRewardWeek>(
  {
    week: { type: String, required: true },
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    points: count,
    expiresAt: { type: Date, required: true }
  },
  { collection: REWARD_COLLECTIONS.weeks, versionKey: false }
);
weekSchema.index({ userId: 1, week: 1, guildId: 1 }, { unique: true });
weekSchema.index({ guildId: 1, week: 1, points: -1 });
weekSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const accountSchema = new Schema<IRewardAccount>(
  {
    userId: { type: String, required: true, unique: true },
    tasks: count,
    fullWeeks: count,
    together: count,
    podiums: count,
    encore: count,
    weekend: count,
    badges: { type: [new Schema({ id: { type: String, required: true }, at: { type: Date, required: true } }, { _id: false })], default: [] },
    skin: { type: String, default: null },
    settledWeek: { type: String, default: null },
    seenAt: { type: Date, default: null }
  },
  { collection: REWARD_COLLECTIONS.accounts, versionKey: false }
);

export const RewardProgress: Model<IRewardProgress> =
  (models.RewardProgress as Model<IRewardProgress> | undefined) ?? model<IRewardProgress>("RewardProgress", progressSchema);
export const RewardWeek: Model<IRewardWeek> =
  (models.RewardWeek as Model<IRewardWeek> | undefined) ?? model<IRewardWeek>("RewardWeek", weekSchema);
export const RewardAccount: Model<IRewardAccount> =
  (models.RewardAccount as Model<IRewardAccount> | undefined) ?? model<IRewardAccount>("RewardAccount", accountSchema);
