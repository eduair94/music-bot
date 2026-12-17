import { model, models, Schema, type Model, type Types } from "mongoose";
import type { TicketMode } from "./TicketConfig";

/**
 * One member ticket in a server (/ticket open, the panel). The bot can't read
 * message content (no MessageContent intent), so there is no transcript:
 * `events` is the structured record of who opened, claimed, closed… and when,
 * which the log channel also gets one card at a time.
 */
export type TicketStatus = "open" | "closed" | "deleted";

export type TicketEventAction = "opened" | "claimed" | "closed" | "reopened" | "renamed" | "added" | "removed" | "deleted";

export interface ITicketEvent {
  at: Date;
  by: string;
  action: TicketEventAction;
  detail: string | null;
}

export interface IServerTicket {
  _id: Types.ObjectId;
  guildId: string;
  number: number;
  /** The private thread or the text channel. */
  channelId: string;
  /** Thread mode: the channel the thread lives in; channel mode: the category. */
  parentId: string | null;
  mode: TicketMode;
  /** The Bypass application that opened it (its welcome card is that bot's message). */
  botId: string;
  openerId: string;
  reasonLabel: string | null;
  status: TicketStatus;
  claimedBy: string | null;
  closedBy: string | null;
  closeReason: string | null;
  /** The welcome card, edited when someone claims. */
  welcomeMessageId: string | null;
  openedAt: Date;
  closedAt: Date | null;
  events: ITicketEvent[];
}

const eventSchema = new Schema<ITicketEvent>(
  {
    at: { type: Date, required: true },
    by: { type: String, required: true },
    action: { type: String, required: true },
    detail: { type: String, default: null }
  },
  { _id: false }
);

const serverTicketSchema = new Schema<IServerTicket>(
  {
    guildId: { type: String, required: true },
    number: { type: Number, required: true },
    channelId: { type: String, required: true },
    parentId: { type: String, default: null },
    mode: { type: String, enum: ["thread", "channel"], required: true },
    botId: { type: String, required: true },
    openerId: { type: String, required: true },
    reasonLabel: { type: String, default: null },
    status: { type: String, enum: ["open", "closed", "deleted"], default: "open" },
    claimedBy: { type: String, default: null },
    closedBy: { type: String, default: null },
    closeReason: { type: String, default: null },
    welcomeMessageId: { type: String, default: null },
    openedAt: { type: Date, default: () => new Date() },
    closedAt: { type: Date, default: null },
    events: { type: [eventSchema], default: [] }
  },
  { collection: "servertickets" }
);

serverTicketSchema.index({ guildId: 1, openerId: 1, status: 1 });
serverTicketSchema.index({ guildId: 1, number: 1 }, { unique: true });
serverTicketSchema.index({ channelId: 1 });

export const ServerTicket: Model<IServerTicket> =
  (models.ServerTicket as Model<IServerTicket>) || model<IServerTicket>("ServerTicket", serverTicketSchema);
