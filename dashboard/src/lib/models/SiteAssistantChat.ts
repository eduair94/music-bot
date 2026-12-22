import { Schema, model, models, type Model } from "mongoose";
import type { UiMessage } from "../assistant/chat-model";

/**
 * A member's saved site assistant chat (lib/assistant/chat-service.ts), so the
 * same chats appear on their other devices. `messages` holds only what
 * chat-model.ts `parseChat` let through: known fields, bounded, no confirm
 * tokens. A deleted chat keeps its id for a while without title or messages,
 * so a device that still has a copy cannot bring it back.
 */
export interface SiteAssistantChatDoc {
  /** Discord id of the owner. */
  userId: string;
  /** Made by the browser, so saving the same chat twice updates it. */
  chatId: string;
  title: string;
  titleAt: number;
  createdAt: number;
  updatedAt: number;
  /** Goes up by one with every change. */
  rev: number;
  messages: UiMessage[];
  /** ms; null while the chat exists. */
  deletedAt: number | null;
  expiresAt: Date;
}

const schema = new Schema<SiteAssistantChatDoc>(
  {
    userId: { type: String, required: true },
    chatId: { type: String, required: true },
    title: { type: String, default: "" },
    titleAt: { type: Number, default: 0 },
    createdAt: { type: Number, default: 0 },
    updatedAt: { type: Number, default: 0 },
    rev: { type: Number, required: true },
    messages: { type: [Schema.Types.Mixed], default: [] } as never,
    deletedAt: { type: Number, default: null },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { versionKey: false },
);
schema.index({ userId: 1, chatId: 1 }, { unique: true });
// The list: one member's chats that exist, newest first; also counts and finds the oldest.
schema.index({ userId: 1, deletedAt: 1, updatedAt: -1 });

export const SiteAssistantChat = (models.SiteAssistantChat as Model<SiteAssistantChatDoc> | undefined) || model<SiteAssistantChatDoc>("SiteAssistantChat", schema, "siteassistantchats");
