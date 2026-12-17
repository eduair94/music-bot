import { model, models, Schema, type Model } from "mongoose";

/**
 * A message on the board: the header line Bypass posted and the forwarded
 * copy below it, so later stars edit the count and a drop below the
 * threshold removes both. One per source message (unique), so two reactions
 * at the same moment can't post it twice.
 */
export interface IStarboardEntry {
  guildId: string;
  sourceChannelId: string;
  sourceMessageId: string;
  authorId: string;
  boardChannelId: string;
  headerMessageId: string;
  forwardMessageId: string | null;
  /** The count the header shows. */
  stars: number;
  updatedAt: Date;
}

const starboardEntrySchema = new Schema<IStarboardEntry>(
  {
    guildId: { type: String, required: true },
    sourceChannelId: { type: String, required: true },
    sourceMessageId: { type: String, required: true },
    authorId: { type: String, required: true },
    boardChannelId: { type: String, required: true },
    headerMessageId: { type: String, required: true },
    forwardMessageId: { type: String, default: null },
    stars: { type: Number, default: 0 }
  },
  { timestamps: { createdAt: true, updatedAt: true }, collection: "starboardentries" }
);

starboardEntrySchema.index({ guildId: 1, sourceMessageId: 1 }, { unique: true });

export const StarboardEntry: Model<IStarboardEntry> =
  (models.StarboardEntry as Model<IStarboardEntry>) || model<IStarboardEntry>("StarboardEntry", starboardEntrySchema);
