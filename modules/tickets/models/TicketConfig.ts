import { model, models, Schema, type Model } from "mongoose";

/**
 * A server's ticket setup (/ticket setup, /ticket panel, /ticket reason):
 * who staff are, where tickets open and how, the optional log channel, the
 * reasons members pick from and the running ticket number.
 *
 * Not the website's support tickets (shared/tickets.ts): those are the
 * Bypass support server's own, in another collection.
 */
export type TicketMode = "thread" | "channel";

export interface ITicketReason {
  /** Stable select value, derived from the label. */
  id: string;
  label: string;
  description: string | null;
}

export interface ITicketConfig {
  guildId: string;
  staffRoleIds: string[];
  logChannelId: string | null;
  mode: TicketMode;
  /** Channel mode: where ticket channels are created. */
  categoryId: string | null;
  /** Open tickets a member may have at once. */
  maxOpen: number;
  reasons: ITicketReason[];
  /** Last ticket number handed out (atomic $inc). */
  counter: number;
  /** Where the panel is (thread mode: the parent of every ticket thread). */
  panelChannelId: string | null;
  panelMessageId: string | null;
  panelTitle: string | null;
  panelText: string | null;
}

const reasonSchema = new Schema<ITicketReason>(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    description: { type: String, default: null }
  },
  { _id: false }
);

const ticketConfigSchema = new Schema<ITicketConfig>(
  {
    guildId: { type: String, required: true, unique: true },
    staffRoleIds: { type: [String], default: [] },
    logChannelId: { type: String, default: null },
    mode: { type: String, enum: ["thread", "channel"], default: "thread" },
    categoryId: { type: String, default: null },
    maxOpen: { type: Number, default: 1, min: 1 },
    reasons: { type: [reasonSchema], default: [] },
    counter: { type: Number, default: 0 },
    panelChannelId: { type: String, default: null },
    panelMessageId: { type: String, default: null },
    panelTitle: { type: String, default: null },
    panelText: { type: String, default: null }
  },
  { timestamps: true, collection: "ticketconfigs" }
);

export const TicketConfig: Model<ITicketConfig> =
  (models.TicketConfig as Model<ITicketConfig>) || model<ITicketConfig>("TicketConfig", ticketConfigSchema);
