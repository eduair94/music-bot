import { chatApi } from "@/lib/assistant/chat-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/assistant/chats/:chatId — one saved chat with its messages. */
export const GET = chatApi.read;

/** PUT /api/assistant/chats/:chatId — saves a chat, merging it with the account's copy. */
export const PUT = chatApi.save;

/** DELETE /api/assistant/chats/:chatId — deletes one chat on every device. */
export const DELETE = chatApi.remove;
