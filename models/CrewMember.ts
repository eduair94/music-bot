import { type Model, model, models, Schema } from "mongoose";

/**
 * One person who joined the official Bypass server (services/hq/crew.ts).
 * The row outlives the membership (`leftAt`), so someone who comes back keeps
 * their number and the joining gifts are given once.
 */
export interface ICrewMember {
  userId: string;
  /** Order of arrival: "crew member #12". */
  number: number;
  joinedAt: Date;
  /** Discord's join message already answered with a card, so none gets two. */
  arrivalId?: string | null;
  /** The joining gifts (XP and the 24 h pass) were given. */
  giftsAt?: Date | null;
  leftAt?: Date | null;
  /** Has not accepted the rules yet, so has no roles: Discord drops the rules screen for whoever has one. */
  pending?: boolean;
  /** Last time the membership and the level role were checked. */
  checkedAt: Date;
}

const crewMemberSchema = new Schema<ICrewMember>(
  {
    userId: { type: String, required: true, unique: true },
    number: { type: Number, required: true, unique: true },
    joinedAt: { type: Date, required: true },
    arrivalId: { type: String, default: null },
    giftsAt: { type: Date, default: null },
    leftAt: { type: Date, default: null },
    pending: { type: Boolean, default: false },
    checkedAt: { type: Date, required: true }
  },
  { timestamps: false, collection: "crewmembers", versionKey: false }
);

crewMemberSchema.index({ leftAt: 1, checkedAt: 1 });

export const CrewMember: Model<ICrewMember> =
  (models.CrewMember as Model<ICrewMember> | undefined) ?? model<ICrewMember>("CrewMember", crewMemberSchema);
