import "server-only";
import { auth } from "../../auth";
import { SiteAssistantChat } from "../models/SiteAssistantChat";
import { connectToDatabase } from "../mongodb";
import { chatRoutes } from "./chat-http";
import type { Chat } from "./chat-model";
import type { ChatRepo } from "./chat-service";

/** A slow database must not hold a request open: the browser keeps its copy and tries again. */
const MAX_TIME_MS = 5000;

async function chats() {
  await connectToDatabase();
  // The unique index is what stops two first saves from making two chats.
  await SiteAssistantChat.init();
  return SiteAssistantChat;
}

const isDuplicateKey = (error: unknown): boolean => typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;

const fields = (chat: Chat, expiresAt: number) => ({
  title: chat.title,
  titleAt: chat.titleAt,
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
  messages: chat.messages,
  expiresAt: new Date(expiresAt),
});

const tombstone = (now: number, expiresAt: number) => ({
  $set: { title: "", titleAt: 0, messages: [], deletedAt: now, updatedAt: now, expiresAt: new Date(expiresAt) },
  $inc: { rev: 1 },
});

/** The assistant chats in Mongo (`siteassistantchats`). Every filter starts with the owner's id. */
const chatRepo: ChatRepo = {
  async list(userId, limit) {
    const rows = await (await chats())
      .find({ userId, deletedAt: null }, { _id: 0, chatId: 1, title: 1, createdAt: 1, updatedAt: 1, rev: 1 })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .maxTimeMS(MAX_TIME_MS)
      .lean();
    return rows.map((r) => ({ id: r.chatId, title: r.title, createdAt: r.createdAt, updatedAt: r.updatedAt, rev: r.rev }));
  },
  async deletedIds(userId, limit) {
    const rows = await (await chats())
      .find({ userId, deletedAt: { $gt: 0 } }, { _id: 0, chatId: 1 })
      .sort({ deletedAt: -1 })
      .limit(limit)
      .maxTimeMS(MAX_TIME_MS)
      .lean();
    return rows.map((r) => r.chatId);
  },
  async find(userId, id) {
    const doc = await (await chats()).findOne({ userId, chatId: id }).maxTimeMS(MAX_TIME_MS).lean();
    if (!doc) return null;
    return {
      id: doc.chatId,
      title: doc.title,
      titleAt: doc.titleAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      messages: doc.messages,
      rev: doc.rev,
      deleted: doc.deletedAt !== null,
    };
  },
  async insert(userId, chat, expiresAt) {
    try {
      await (await chats()).create({ userId, chatId: chat.id, ...fields(chat, expiresAt), rev: 1, deletedAt: null });
      return true;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  },
  async replace(userId, chat, rev, expiresAt) {
    const result = await (await chats()).updateOne({ userId, chatId: chat.id, rev, deletedAt: null }, { $set: { ...fields(chat, expiresAt), rev: rev + 1 } });
    return result.matchedCount === 1;
  },
  async bury(userId, ids, now, expiresAt) {
    const collection = await chats();
    if (ids?.length === 1) {
      const [chatId] = ids;
      const once = () => collection.updateOne({ userId, chatId }, { ...tombstone(now, expiresAt), $setOnInsert: { createdAt: now } }, { upsert: true });
      try {
        await once();
      } catch (error) {
        // Its first save arrived in between: now there is a chat to delete.
        if (!isDuplicateKey(error)) throw error;
        await once();
      }
      return;
    }
    await collection.updateMany({ userId, deletedAt: null, ...(ids ? { chatId: { $in: ids } } : {}) }, tombstone(now, expiresAt));
  },
  async pruneDeleted(userId, keep) {
    const collection = await chats();
    const old = await collection.find({ userId, deletedAt: { $gt: 0 } }, { _id: 1 }).sort({ deletedAt: -1 }).skip(keep).maxTimeMS(MAX_TIME_MS).lean();
    if (old.length) await collection.deleteMany({ userId, _id: { $in: old.map((d) => d._id) } });
  },
};

/** The handlers behind /api/assistant/chats and /api/assistant/chats/[chatId]: one instance, so its rate limits hold across both. */
export const chatApi = chatRoutes({ repo: chatRepo, userId: async () => (await auth())?.user?.discordId });
