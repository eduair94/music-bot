import { type Model, model, models, Schema } from "mongoose";

/**
 * The cross-server market. Listing takes the items off the seller first
 * (escrow) and charges the listing fee; a sale pays the seller minus the sale
 * tax; a cancelled or expired listing gives the items back. Each of those
 * moves is a ledger transaction keyed by the listing, and `settled` marks
 * the end of the move a status change started, so the recovery sweep can
 * finish any of them after a restart.
 */

export type ListingStatus = "escrow" | "open" | "sold" | "cancelled" | "expired" | "failed";

export interface IMarketListing {
  _id: string;
  sellerId: string;
  /** Server it was listed from (shown, not a limit: the market is global). */
  guildId: string | null;
  itemId: string;
  quantity: number;
  unitPrice: number;
  total: number;
  fee: number;
  status: ListingStatus;
  buyerId: string | null;
  /** Ledger id of the current sale (one per purchase attempt, so a refused one can be bought again). */
  buyId: string | null;
  /** The items or coins of the last status change have moved. */
  settled: boolean;
  expiresAt: Date;
  purgeAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const listingSchema = new Schema<IMarketListing>(
  {
    _id: { type: String, required: true },
    sellerId: { type: String, required: true },
    guildId: { type: String, default: null },
    itemId: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitPrice: { type: Number, required: true },
    total: { type: Number, required: true },
    fee: { type: Number, default: 0 },
    status: { type: String, enum: ["escrow", "open", "sold", "cancelled", "expired", "failed"], default: "escrow" },
    buyerId: { type: String, default: null },
    buyId: { type: String, default: null },
    settled: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "economymarket", versionKey: false }
);

listingSchema.index({ status: 1, itemId: 1, unitPrice: 1 });
listingSchema.index({ status: 1, unitPrice: 1 });
listingSchema.index({ sellerId: 1, status: 1, updatedAt: -1 });
listingSchema.index({ status: 1, expiresAt: 1 });
listingSchema.index({ settled: 1, updatedAt: 1 });
listingSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const MarketListing: Model<IMarketListing> =
  (models.MarketListing as Model<IMarketListing> | undefined) ?? model<IMarketListing>("MarketListing", listingSchema);
