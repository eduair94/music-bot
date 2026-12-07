import mongoose, { Schema } from "mongoose";
import type { UsageDay, UsageRolling, UsageSource } from "../../../../shared/usage";

/**
 * Daily metrics snapshot (read model for the dashboard).
 * Same collection the bot writes to (models/MetricsSnapshot.ts in the bot).
 * `activeGuilds` = servers that played music or ran a command that day
 * (before 2026-11-28 it was a point-in-time sample, almost always 0).
 */
export interface IMetricsSnapshot extends Partial<Omit<UsageDay, "date" | "activeGuilds">>, Partial<UsageRolling> {
  date: string;
  totalGuilds: number;
  totalMembers: number;
  activeGuilds: number;
  premiumUsers: number;
  founders: number;
  usageSource?: UsageSource;
  capturedAt: Date;
}

const metricsSnapshotSchema = new Schema<IMetricsSnapshot>({
  date: { type: String, required: true, unique: true, index: true },
  totalGuilds: { type: Number, default: 0 },
  totalMembers: { type: Number, default: 0 },
  activeGuilds: { type: Number, default: 0 },
  premiumUsers: { type: Number, default: 0 },
  founders: { type: Number, default: 0 },
  activeUsers: Number,
  listeners: Number,
  commandUsers: Number,
  plays: Number,
  peakVoiceChannels: Number,
  peakListeners: Number,
  listeningMinutes: Number,
  voiceMinutes: Number,
  voiceSessions: Number,
  wauGuilds: Number,
  wauUsers: Number,
  mauGuilds: Number,
  mauUsers: Number,
  usageSource: { type: String, enum: ["live", "events"] },
  capturedAt: { type: Date, default: Date.now },
}, {
  // `listeners` shadows Document#listeners, which nothing calls: snapshots are
  // written with update operators and read lean (Mongoose itself uses $listeners).
  suppressReservedKeysWarning: true,
});

export const MetricsSnapshot =
  mongoose.models.MetricsSnapshot ||
  mongoose.model<IMetricsSnapshot>("MetricsSnapshot", metricsSnapshotSchema);

export default MetricsSnapshot;
