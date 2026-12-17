import { errorResponse, fail, json, sessionUser } from "@/lib/activity/http";
import { isInstanceId, joinRoom, pollRoom } from "@/lib/activity/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ instanceId: string }>;
}

/** POST /api/activity/rooms/[instanceId] — join the room of this Activity instance (checked against Discord). */
export async function POST(request: Request, { params }: RouteContext) {
  const { instanceId } = await params;
  const user = sessionUser(request);
  if (!user) return fail("signed_out", 401);
  if (!isInstanceId(instanceId)) return fail("bad_request", 400);
  try {
    return json(await joinRoom(instanceId, user));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * GET /api/activity/rooms/[instanceId]?since=<version> — the room as this
 * player sees it, held open (up to 20 s) until it changes past `since`.
 */
export async function GET(request: Request, { params }: RouteContext) {
  const { instanceId } = await params;
  const user = sessionUser(request);
  if (!user) return fail("signed_out", 401);
  if (!isInstanceId(instanceId)) return fail("bad_request", 400);
  const since = Number(new URL(request.url).searchParams.get("since") ?? 0);
  try {
    return json(await pollRoom(instanceId, user, Number.isFinite(since) ? since : 0, request.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
