import { model, models, Schema, type Model } from "mongoose";
import { CASE_ACTIONS, type CaseAction } from "../services/caseLogic";
import { LOCKDOWN_TARGETS, type LockdownTarget } from "../services/lockdownLogic";

/**
 * One moderation action (ban, kick, timeout, warning, note, lockdown…) in a
 * server, numbered per server (#1, #2…) by ModerationCounter. Cases are kept,
 * never deleted: a wrong warning is voided (it stops counting) and its reason
 * can be edited, so the history stays complete.
 */
export interface IModerationCase {
  guildId: string;
  number: number;
  action: CaseAction;
  /** The member acted on; null for server-wide actions (lockdown). */
  targetId: string | null;
  /** Their username at the time, so the history reads well after they leave. */
  targetName: string | null;
  /** Who did it: a moderator, or the bot itself for automatic actions. */
  moderatorId: string;
  /** What a lockdown paused (lockdown and unlock only). */
  scope: LockdownTarget | null;
  reason: string | null;
  durationMs: number | null;
  /** When a timeout, temporary ban or lockdown ends. */
  expiresAt: Date | null;
  /** A temporary ban still waiting for its automatic unban. */
  pending: boolean;
  /** The bot user that performed it: only that bot can lift its temporary ban. */
  botId: string | null;
  /** The member got a DM about it. */
  dmSent: boolean;
  /** Taken by the bot itself (warning escalation, temporary ban expiry). */
  auto: boolean;
  /** The case that caused it (the warning that escalated). */
  causeCase: number | null;
  /** A voided warning no longer counts toward escalation. */
  voided: boolean;
  /** The mod-log post, edited when the reason changes. */
  logChannelId: string | null;
  logMessageId: string | null;
  editedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const moderationCaseSchema = new Schema<IModerationCase>(
  {
    guildId: { type: String, required: true },
    number: { type: Number, required: true },
    action: { type: String, enum: CASE_ACTIONS, required: true },
    targetId: { type: String, default: null },
    targetName: { type: String, default: null },
    moderatorId: { type: String, required: true },
    scope: { type: String, enum: [...LOCKDOWN_TARGETS, null], default: null },
    reason: { type: String, default: null },
    durationMs: { type: Number, default: null },
    expiresAt: { type: Date, default: null },
    pending: { type: Boolean, default: false },
    botId: { type: String, default: null },
    dmSent: { type: Boolean, default: false },
    auto: { type: Boolean, default: false },
    causeCase: { type: Number, default: null },
    voided: { type: Boolean, default: false },
    logChannelId: { type: String, default: null },
    logMessageId: { type: String, default: null },
    editedBy: { type: String, default: null }
  },
  { timestamps: true, collection: "modcases" }
);

// The safety net under the atomic counter: a number is never given twice.
moderationCaseSchema.index({ guildId: 1, number: 1 }, { unique: true });
// /mod cases for one member, newest first; warning counts.
moderationCaseSchema.index({ guildId: 1, targetId: 1, number: -1 });
// The temporary-ban sweep.
moderationCaseSchema.index({ pending: 1, botId: 1, expiresAt: 1 }, { partialFilterExpression: { pending: true } });

export const ModerationCase: Model<IModerationCase> =
  (models.ModerationCase as Model<IModerationCase>) || model<IModerationCase>("ModerationCase", moderationCaseSchema);
