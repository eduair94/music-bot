import "server-only";
import { NextResponse } from "next/server";
import { activityConfig } from "./config";
import { DiscordCallError } from "./discord";
import { RoomError } from "./rooms";
import { RoomUnavailableError } from "./store";
import { type ActivityUser, readSession } from "./tokens";

/** Shared plumbing of the api/activity routes: JSON answers, the bearer session, error mapping. */

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function fail(code: string, status: number): NextResponse {
  return json({ error: code }, status);
}

/** The signed-in Activity user of a request (Authorization: Bearer <session>), or null. */
export function sessionUser(request: Request): ActivityUser | null {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  return readSession(token, activityConfig().secret, Date.now());
}

/** Turn a thrown error into the answer the client understands. */
export function errorResponse(error: unknown): NextResponse {
  if (error instanceof RoomError) return fail(error.code, error.status);
  if (error instanceof RoomUnavailableError) return fail("unavailable", 503);
  if (error instanceof DiscordCallError) {
    console.warn("[activity]", error.message);
    return fail("discord", 502);
  }
  console.error("[activity] Request failed:", error);
  return fail("server", 500);
}
