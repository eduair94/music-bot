import { type Model, model, models, Schema } from "mongoose";
import type { BlackjackState } from "../services/blackjackLogic";
import type { DuelResult } from "../services/duelLogic";

/**
 * Blackjack hands and dice duels live in Mongo between button presses, so a
 * restart never eats a bet: the recovery sweep (services/recovery.ts)
 * finishes or refunds whatever was in flight. Finished rows are purged a
 * day later (`purgeAt`).
 */

export type BlackjackStatus = "new" | "playing" | "doubling" | "settling" | "done" | "void";

export interface IBlackjackGame {
  _id: string;
  userId: string;
  guildId: string | null;
  bet: number;
  state: BlackjackState;
  /** The state a double leads to, while its extra bet is being taken. */
  pending: BlackjackState | null;
  status: BlackjackStatus;
  /** True while the hand is open: one open hand per person (partial unique index). */
  active: boolean | null;
  /** Optimistic concurrency: every move bumps it. */
  rev: number;
  /** An idle hand stands by itself after this. */
  expiresAt: Date;
  purgeAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const blackjackSchema = new Schema<IBlackjackGame>(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true },
    guildId: { type: String, default: null },
    bet: { type: Number, required: true },
    state: { type: Schema.Types.Mixed, required: true },
    pending: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: ["new", "playing", "doubling", "settling", "done", "void"], default: "new" },
    active: { type: Boolean, default: true },
    rev: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "economyblackjack", versionKey: false }
);

blackjackSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { active: true } });
blackjackSchema.index({ status: 1, updatedAt: 1 });
blackjackSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const BlackjackGame: Model<IBlackjackGame> =
  (models.BlackjackGame as Model<IBlackjackGame> | undefined) ?? model<IBlackjackGame>("BlackjackGame", blackjackSchema);

export type DuelStatus = "escrow" | "open" | "accepted" | "settled" | "declined" | "cancelled" | "expired" | "failed";

export interface IDuel {
  _id: string;
  guildId: string;
  challengerId: string;
  targetId: string;
  stake: number;
  status: DuelStatus;
  result: DuelResult | null;
  /** Ledger id of the accepted roll's settlement (one per acceptance, so a refused one can be retried). */
  settleId: string | null;
  /** The challenger's stake went back (declined, cancelled, expired). */
  refunded: boolean;
  expiresAt: Date;
  purgeAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const duelSchema = new Schema<IDuel>(
  {
    _id: { type: String, required: true },
    guildId: { type: String, required: true },
    challengerId: { type: String, required: true },
    targetId: { type: String, required: true },
    stake: { type: Number, required: true },
    status: { type: String, enum: ["escrow", "open", "accepted", "settled", "declined", "cancelled", "expired", "failed"], default: "escrow" },
    result: { type: Schema.Types.Mixed, default: null },
    settleId: { type: String, default: null },
    refunded: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "economyduels", versionKey: false }
);

duelSchema.index({ status: 1, updatedAt: 1 });
duelSchema.index({ status: 1, expiresAt: 1 });
duelSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const Duel: Model<IDuel> = (models.Duel as Model<IDuel> | undefined) ?? model<IDuel>("Duel", duelSchema);
