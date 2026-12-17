import { model, models, Schema, type Model } from "mongoose";

/**
 * Invite uses credited to a member in a server: how many times invites they
 * made were used while tracking was on. Not joins (services/inviteLogic.ts).
 */
export interface IInviteCount {
  guildId: string;
  userId: string;
  uses: number;
  updatedAt: Date;
}

const inviteCountSchema = new Schema<IInviteCount>(
  {
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    uses: { type: Number, default: 0 }
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: "invitecounts" }
);

inviteCountSchema.index({ guildId: 1, userId: 1 }, { unique: true });
inviteCountSchema.index({ guildId: 1, uses: -1 });

export const InviteCount: Model<IInviteCount> = (models.InviteCount as Model<IInviteCount>) || model<IInviteCount>("InviteCount", inviteCountSchema);
