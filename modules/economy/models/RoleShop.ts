import { type Model, model, models, Schema } from "mongoose";

/**
 * A server's role shop: roles its admins put up for coins. Coins spent here
 * are burned. A purchase is recorded before the coins move, so a restart
 * between taking the coins and giving the role is refunded by the sweep.
 */
export interface IRoleListing {
  guildId: string;
  roleId: string;
  price: number;
  addedBy: string;
  createdAt?: Date;
}

const roleListingSchema = new Schema<IRoleListing>(
  {
    guildId: { type: String, required: true },
    roleId: { type: String, required: true },
    price: { type: Number, required: true },
    addedBy: { type: String, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "economyroles", versionKey: false }
);

roleListingSchema.index({ guildId: 1, roleId: 1 }, { unique: true });

export const RoleListing: Model<IRoleListing> =
  (models.RoleListing as Model<IRoleListing> | undefined) ?? model<IRoleListing>("RoleListing", roleListingSchema);

export type RolePurchaseStatus = "paying" | "paid" | "granted" | "refunded" | "failed";

export interface IRolePurchase {
  _id: string;
  guildId: string;
  roleId: string;
  userId: string;
  price: number;
  status: RolePurchaseStatus;
  purgeAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const rolePurchaseSchema = new Schema<IRolePurchase>(
  {
    _id: { type: String, required: true },
    guildId: { type: String, required: true },
    roleId: { type: String, required: true },
    userId: { type: String, required: true },
    price: { type: Number, required: true },
    status: { type: String, enum: ["paying", "paid", "granted", "refunded", "failed"], default: "paying" },
    purgeAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "economyrolepurchases", versionKey: false }
);

rolePurchaseSchema.index({ status: 1, updatedAt: 1 });
rolePurchaseSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const RolePurchase: Model<IRolePurchase> =
  (models.RolePurchase as Model<IRolePurchase> | undefined) ?? model<IRolePurchase>("RolePurchase", rolePurchaseSchema);
