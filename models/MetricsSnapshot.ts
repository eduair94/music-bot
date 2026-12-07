import { Schema, model } from "mongoose";
import type { UsageDay, UsageRolling, UsageSource } from "../shared/usage";

/**
 * Daily metrics snapshot — one document per calendar day (UTC).
 *
 * Written by the primary (services/metricsSnapshot.ts) so the dashboard can
 * chart real growth and usage over time. Server and member totals are
 * sampled; the usage fields (shared/usage.ts) are the day's distinct actives
 * and voice counts, rolled up from Redis by services/usage/rollup.ts.
 *
 * `activeGuilds` changed meaning on 2026-11-28: before, it was the servers
 * playing at the moment of the sample (almost always 0); now it is the
 * servers that played music or ran a command that day.
 */
export interface IMetricsSnapshot extends Partial<Omit<UsageDay, "date" | "activeGuilds">>, Partial<UsageRolling> {
  /** UTC calendar day, "YYYY-MM-DD" — one snapshot per day */
  date: string;
  /** Servers the bot was in at capture time */
  totalGuilds: number;
  /** Sum of member counts across all servers (reach) */
  totalMembers: number;
  /** Servers that played music or ran a command that day (see the note above) */
  activeGuilds: number;
  /** Active premium patrons */
  premiumUsers: number;
  /** Founder-tier patrons */
  founders: number;
  /** Where the usage numbers came from; missing = no usage data for that day */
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

export const MetricsSnapshot = model<IMetricsSnapshot>("MetricsSnapshot", metricsSnapshotSchema);
export default MetricsSnapshot;
