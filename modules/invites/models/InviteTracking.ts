import { model, models, Schema, type Model } from "mongoose";

/**
 * A server's invite tracking (/invites tracking): on or off, and the last
 * snapshot of its invites' use counts that the next one is compared with
 * (services/inviteLogic.ts). One per server.
 */
export interface IStoredInvite {
  code: string;
  inviterId: string | null;
  uses: number;
  maxUses: number;
  expiresAt: Date | null;
  createdAt: Date | null;
}

export interface IInviteTracking {
  guildId: string;
  enabled: boolean;
  snapshot: IStoredInvite[];
  /** When the snapshot's invites were listed; null before the first one (no baseline yet). */
  snapshotAt: Date | null;
}

const storedInviteSchema = new Schema<IStoredInvite>(
  {
    code: { type: String, required: true },
    inviterId: { type: String, default: null },
    uses: { type: Number, default: 0 },
    maxUses: { type: Number, default: 0 },
    expiresAt: { type: Date, default: null },
    createdAt: { type: Date, default: null }
  },
  { _id: false }
);

const inviteTrackingSchema = new Schema<IInviteTracking>(
  {
    guildId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    snapshot: { type: [storedInviteSchema], default: [] },
    snapshotAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "invitetracking" }
);

inviteTrackingSchema.index({ enabled: 1 });

export const InviteTracking: Model<IInviteTracking> =
  (models.InviteTracking as Model<IInviteTracking>) || model<IInviteTracking>("InviteTracking", inviteTrackingSchema);
