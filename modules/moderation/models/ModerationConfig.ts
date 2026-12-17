import { model, models, Schema, type Model } from "mongoose";
import { ESCALATION_ACTIONS, type EscalationRule } from "../services/escalationLogic";

/**
 * A server's moderation settings (/mod config). Kept apart from
 * GuildSettings so the module owns its data; a server without a document
 * gets the defaults in services/config.ts.
 */
export interface IModerationConfig {
  guildId: string;
  /** Where every action is posted; null = no mod log. */
  logChannelId: string | null;
  /** DM the member before a ban or kick and after a timeout or warning. */
  dmMembers: boolean;
  escalationEnabled: boolean;
  escalationRules: EscalationRule[];
}

const ruleSchema = new Schema<EscalationRule>(
  {
    warnings: { type: Number, required: true },
    action: { type: String, enum: ESCALATION_ACTIONS, required: true },
    durationMs: { type: Number, default: null }
  },
  { _id: false }
);

const moderationConfigSchema = new Schema<IModerationConfig>(
  {
    guildId: { type: String, required: true, unique: true },
    logChannelId: { type: String, default: null },
    dmMembers: { type: Boolean, default: true },
    escalationEnabled: { type: Boolean, default: true },
    escalationRules: { type: [ruleSchema], default: undefined }
  },
  { timestamps: true, collection: "modconfigs" }
);

export const ModerationConfig: Model<IModerationConfig> =
  (models.ModerationConfig as Model<IModerationConfig>) || model<IModerationConfig>("ModerationConfig", moderationConfigSchema);
