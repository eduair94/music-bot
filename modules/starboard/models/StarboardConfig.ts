import { model, models, Schema, type Model } from "mongoose";

/**
 * A server's starboard (/starboard setup): where starred messages go, which
 * emoji counts and how many it takes. One per server.
 */
export interface IStarboardConfig {
  guildId: string;
  enabled: boolean;
  /** The board channel; null until /starboard setup (ignore lists may come first). */
  channelId: string | null;
  /** Unicode ("⭐") or custom ("name:id", "a:name:id"); services/starboardLogic.ts. */
  emoji: string;
  threshold: number;
  /** Whether the author's own star counts. */
  selfStar: boolean;
  /** Repost messages from age-restricted channels (only into an age-restricted board). */
  allowNsfw: boolean;
  /** Take a post off the board when its stars drop below the threshold. */
  removeBelow: boolean;
  ignoredChannelIds: string[];
}

const starboardConfigSchema = new Schema<IStarboardConfig>(
  {
    guildId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    channelId: { type: String, default: null },
    emoji: { type: String, default: "⭐" },
    threshold: { type: Number, default: 3, min: 1 },
    selfStar: { type: Boolean, default: false },
    allowNsfw: { type: Boolean, default: false },
    removeBelow: { type: Boolean, default: true },
    ignoredChannelIds: { type: [String], default: [] }
  },
  { timestamps: true, collection: "starboardconfigs" }
);

export const StarboardConfig: Model<IStarboardConfig> =
  (models.StarboardConfig as Model<IStarboardConfig>) || model<IStarboardConfig>("StarboardConfig", starboardConfigSchema);
