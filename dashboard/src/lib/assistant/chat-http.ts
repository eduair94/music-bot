/**
 * The /api/assistant/chats handlers: who is asking, what they may do, and
 * answers that never carry a chat's text into the logs. The session and the
 * database are passed in (the routes wire the real ones), so the ownership
 * rules are tested through the same code that serves them.
 */

import { NextResponse } from "next/server";
import { isSameOrigin, RateLimiter } from "../admin/guards";
import { deleteAllChats, deleteChat, listChats, readChat, saveChat, type ChatRepo } from "./chat-service";

/** A 40 000 character chat with its ids and labels, in a script of three bytes per letter, is under 200 KB. */
export const MAX_CHAT_BODY_BYTES = 400_000;

// A person makes one or two of these per question; a browser catching up after a sign-in sends up to 50 saves.
const PER_MINUTE = 120;

const SAVE_STATUS = { invalid: 400, gone: 410, busy: 503 } as const;

export interface ChatRouteDeps {
  repo: ChatRepo;
  /** The signed-in member's Discord id. The only identity these handlers accept. */
  userId: () => Promise<string | null | undefined>;
  now?: () => number;
}

interface Context {
  params: Promise<{ chatId: string }>;
}

function answer(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** The request's JSON, or undefined when it is too large or not JSON. */
async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_CHAT_BODY_BYTES) return undefined;
  try {
    const text = await request.text();
    return Buffer.byteLength(text) > MAX_CHAT_BODY_BYTES ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function chatRoutes({ repo, userId, now = Date.now }: ChatRouteDeps) {
  const limits = { read: new RateLimiter(PER_MINUTE, 60_000), write: new RateLimiter(PER_MINUTE, 60_000) };

  /** Runs `work` for the signed-in member, or refuses; anything it throws becomes a plain 500. */
  async function asOwner(request: Request, kind: "read" | "write", work: (owner: string) => Promise<NextResponse>): Promise<NextResponse> {
    if (kind === "write" && !isSameOrigin(request.headers, request.headers.get("host"))) return answer({ error: "forbidden" }, 403);
    const owner = await userId();
    if (!owner) return answer({ error: "unauthorized" }, 401);
    if (!limits[kind].allow(owner)) return answer({ error: "rate_limited" }, 429, { "Retry-After": "60" });
    try {
      return await work(owner);
    } catch (error) {
      // The name only: a database error's message can quote the document.
      console.error("[assistant] saved chats failed:", error instanceof Error ? error.name : typeof error);
      return answer({ error: "unavailable" }, 500);
    }
  }

  return {
    /** The member's chats without their messages, and the ids of deleted ones. */
    list: (request: Request) => asOwner(request, "read", async (owner) => answer(await listChats(repo, owner, now()))),

    /** Deletes every chat of the member. */
    clear: (request: Request) =>
      asOwner(request, "write", async (owner) => {
        await deleteAllChats(repo, owner, now());
        return answer({ ok: true });
      }),

    /** One of the member's chats, with its messages. */
    read: (request: Request, { params }: Context) =>
      asOwner(request, "read", async (owner) => {
        const found = await readChat(repo, owner, (await params).chatId);
        return found ? answer(found) : answer({ error: "not_found" }, 404);
      }),

    /** Saves a chat by merging it into the account's copy; answers with the result. */
    save: (request: Request, { params }: Context) =>
      asOwner(request, "write", async (owner) => {
        const saved = await saveChat(repo, owner, (await params).chatId, await readBody(request), now());
        return saved.ok ? answer({ rev: saved.rev, chat: saved.chat }) : answer({ error: saved.reason }, SAVE_STATUS[saved.reason]);
      }),

    /** Deletes one chat, for every device. */
    remove: (request: Request, { params }: Context) =>
      asOwner(request, "write", async (owner) => ((await deleteChat(repo, owner, (await params).chatId, now())) ? answer({ ok: true }) : answer({ error: "invalid" }, 400))),
  };
}
