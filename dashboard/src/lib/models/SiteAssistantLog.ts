import { Schema, model, models } from "mongoose";
import type { TurnLog } from "../assistant/telemetry";

/**
 * One site assistant turn (see lib/assistant/telemetry.ts for what is and is
 * never stored). Documents expire 30 days after `ts`.
 */
const toolLogSchema = new Schema(
  {
    name: { type: String, required: true },
    kind: { type: String, required: true },
    ok: { type: Boolean, required: true },
    ms: { type: Number, required: true },
    error: { type: String },
  },
  { _id: false },
);

const siteAssistantLogSchema = new Schema<TurnLog>(
  {
    ts: { type: Date, required: true, default: Date.now, expires: 30 * 86400 },
    signedIn: { type: Boolean, required: true },
    userHash: { type: String, default: null },
    path: { type: String, required: true },
    guildId: { type: String, default: null },
    tools: { type: [toolLogSchema], default: [] },
    rounds: { type: Number, default: 0 },
    model: { type: String, default: "" },
    usage: {
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      cacheReadTokens: { type: Number, default: 0 },
    },
    costUsd: { type: Number, default: 0 },
    finishReason: { type: String, required: true },
    error: { type: String, default: null },
    message: { type: String },
  },
  { versionKey: false },
);

export const SiteAssistantLog = models.SiteAssistantLog || model<TurnLog>("SiteAssistantLog", siteAssistantLogSchema, "siteassistantlogs");
