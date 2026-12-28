import { Schema, model } from "mongoose";
import type { ResumeSnapshot as IResumeSnapshot, SavedTrack } from "../services/resume/logic";

/**
 * Sessions saved at shutdown, and every few seconds while they play, so the
 * bot picks them up after a restart or a crash
 * (services/resume). One document per bot account and server; each bot only
 * reads its own. Documents are consumed at startup; the TTL index removes
 * what a bot that never came back left behind.
 */
const savedTrackSchema = new Schema<SavedTrack>(
  {
    title: { type: String, required: true },
    author: { type: String, default: "" },
    url: { type: String, required: true },
    thumbnail: { type: String, default: "" },
    durationSec: { type: Number, default: 0 },
    requestedById: { type: String, default: null },
    autoplay: { type: Boolean, default: false },
    aiRadio: { type: Boolean, default: false },
    // Absent unless set.
    chosen: Boolean,
    priority: Boolean,
    playNext: Boolean
  },
  { _id: false }
);

const resumeSnapshotSchema = new Schema<IResumeSnapshot>(
  {
    botId: { type: String, required: true },
    guildId: { type: String, required: true },
    savedAt: { type: Date, required: true },
    voiceChannelId: { type: String, required: true },
    textChannelId: { type: String, default: null },
    panel: { type: new Schema({ channelId: String, messageId: String }, { _id: false }), default: null },
    current: { type: savedTrackSchema, default: null },
    positionMs: { type: Number, default: 0 },
    streamMs: { type: Number, default: 0 },
    paused: { type: Boolean, default: false },
    tracks: { type: [savedTrackSchema], default: [] },
    volume: { type: Number, default: 80 },
    repeatMode: { type: Number, default: 0 },
    autoplay: { type: Boolean, default: false },
    autoplaySeen: { type: [String], default: [] },
    radio: { type: Schema.Types.Mixed, default: null },
    audioBitrate: { type: Number, default: 128 },
    filters: { type: [String], default: [] },
    checkpoint: { type: Boolean, default: false },
    crashes: { type: Number, default: 0 }
  },
  { versionKey: false, minimize: false }
);

resumeSnapshotSchema.index({ botId: 1, guildId: 1 }, { unique: true });
resumeSnapshotSchema.index({ savedAt: 1 }, { expireAfterSeconds: 3600 });

export const ResumeSnapshotModel = model<IResumeSnapshot>("ResumeSnapshot", resumeSnapshotSchema);
export default ResumeSnapshotModel;
