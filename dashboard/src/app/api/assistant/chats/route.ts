import { chatApi } from "@/lib/assistant/chat-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/assistant/chats — the member's saved chats, newest first, without their messages. */
export const GET = chatApi.list;

/** DELETE /api/assistant/chats — deletes all of them. */
export const DELETE = chatApi.clear;
