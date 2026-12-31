import { Schema, model } from "mongoose";
import type { IBotEventRecord } from "../shared/types";

/**
 * Bot telemetry events — one document per command execution, track lifecycle
 * event, guild join/leave, or error. Read by the dashboard admin console.
 *
 * Retention: TTL index on `ts`. To change BOT_EVENTS_TTL_DAYS after the index
 * exists, drop the `ts_1` index once (`db.botevents.dropIndex("ts_1")`) so
 * mongoose can recreate it with the new value.
 */
const TTL_DAYS = Math.max(1, Number(process.env.BOT_EVENTS_TTL_DAYS) || 90);

const botEventSchema = new Schema<IBotEventRecord>(
  {
    kind: { type: String, required: true, enum: ["command", "track", "guild", "error", "game", "feedback", "pass"] },
    ts: { type: Date, required: true, default: Date.now },
    guildId: String,
    // command
    userId: String,
    command: String,
    subcommand: String,
    ok: Boolean,
    durationMs: Number,
    error: String,
    // handled refusal (/play with no voice channel, no results...): ok stays true
    refused: String,
    // time the command waited for its member to join voice; not in durationMs
    waitedMs: Number,
    // "channel": the wait was for a voice channel the bot may enter, the member's being closed to it
    waitedFor: String,
    // ms until Discord took the command's first answer; autoAck: the ack guard's, not the command's
    ackMs: Number,
    // ms until that answer left the bot: the rest of ackMs is Discord's
    ackSentMs: Number,
    autoAck: Boolean,
    // what was searched for, on a "noResults" refusal only
    query: String,
    // track / guild
    event: String,
    title: String,
    author: String,
    url: String,
    source: String,
    trackDurationMs: Number,
    // track "stop", "skip" and "error": how long it played before it was cut short;
    // "finish" of a song that came back after a restart: the part played after it
    playedMs: Number,
    // track ends: ms of the time it was on that gave no sound, the cuts the listener hears
    // (absent after a seek or an effect; about 100 ms of silence closes every song)
    cutMs: Number,
    // track "start": ms to its first audio, which way it came (fast | remote | slow | alternate) and why the fast way failed
    fetchMs: Number,
    fetchedBy: String,
    fetchWhy: String,
    // track "stop": people in the voice channel
    heardBy: Number,
    requestedById: String,
    reason: String,
    name: String,
    memberCount: Number,
    // guild setup_applied / setup_undone
    preset: String,
    // guild tip_shown / tip_followed
    feature: String,
    // guild tip_followed: when the tip was shown
    shownAt: Date,
    // guild voice_slow: where a new voice connection was stuck, datagrams resent, fresh joins, ms until ready (absent = never)
    stuck: String,
    resends: Number,
    rejoins: Number,
    readyMs: Number,
    // game start (source above: command | panel | again | stop)
    game: String,
    rounds: Number,
    genre: String,
    // feedback asked / answered (source and reason above): up | down
    rating: String,
    // error
    scope: String,
    message: String,
    stack: String,
    track: String
  },
  { versionKey: false, minimize: true }
);

botEventSchema.index({ kind: 1, ts: -1 });
botEventSchema.index({ guildId: 1, ts: -1 });
botEventSchema.index({ ts: 1 }, { expireAfterSeconds: TTL_DAYS * 86400 });

export const BotEvent = model<IBotEventRecord>("BotEvent", botEventSchema);
export default BotEvent;
