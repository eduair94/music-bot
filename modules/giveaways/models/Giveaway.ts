import { model, models, Schema, type Model, type Types } from "mongoose";

/**
 * One giveaway (/giveaway start). Entrants live on the document and are
 * added and removed atomically by the Enter / Leave buttons, so the count
 * never drifts. `botId` is the Bypass application that posted the card: only
 * that process can edit it, so only that process ends it (the scheduler in
 * services/giveaways.ts filters on it), which also makes the end survive a
 * restart.
 */
export interface IGiveawayEntrant {
  userId: string;
  /** Tickets in the draw: 1, plus the booster bonus when they had one on entering. */
  entries: number;
}

export type GiveawayStatus = "active" | "ended";

export interface IGiveaway {
  _id: Types.ObjectId;
  guildId: string;
  channelId: string;
  /** Null only for the moment between saving and posting the card. */
  messageId: string | null;
  botId: string;
  hostId: string;
  prize: string;
  winnerCount: number;
  endsAt: Date;
  requiredRoleId: string | null;
  minAccountAgeDays: number;
  /** Extra entries for server boosters (0 = none). */
  boosterBonus: number;
  entrants: IGiveawayEntrant[];
  entrantCount: number;
  status: GiveawayStatus;
  /** The draw when it ended. */
  winners: string[];
  /** Everyone drawn by later rerolls, in order. */
  rerolled: string[];
  endedAt: Date | null;
  /** "timer", or the id of the member who ended it early. */
  endedBy: string | null;
  createdAt: Date;
}

const entrantSchema = new Schema<IGiveawayEntrant>(
  {
    userId: { type: String, required: true },
    entries: { type: Number, required: true, min: 1 }
  },
  { _id: false }
);

const giveawaySchema = new Schema<IGiveaway>(
  {
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    messageId: { type: String, default: null },
    botId: { type: String, required: true },
    hostId: { type: String, required: true },
    prize: { type: String, required: true },
    winnerCount: { type: Number, required: true, min: 1 },
    endsAt: { type: Date, required: true },
    requiredRoleId: { type: String, default: null },
    minAccountAgeDays: { type: Number, default: 0 },
    boosterBonus: { type: Number, default: 0 },
    entrants: { type: [entrantSchema], default: [] },
    entrantCount: { type: Number, default: 0 },
    status: { type: String, enum: ["active", "ended"], default: "active" },
    winners: { type: [String], default: [] },
    rerolled: { type: [String], default: [] },
    endedAt: { type: Date, default: null },
    endedBy: { type: String, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "giveaways" }
);

// The scheduler: this bot's running giveaways by end time.
giveawaySchema.index({ status: 1, botId: 1, endsAt: 1 });
// /giveaway list and the autocomplete: a server's giveaways, newest end first.
giveawaySchema.index({ guildId: 1, status: 1, endsAt: -1 });
giveawaySchema.index({ guildId: 1, messageId: 1 });

export const Giveaway: Model<IGiveaway> = (models.Giveaway as Model<IGiveaway>) || model<IGiveaway>("Giveaway", giveawaySchema);
