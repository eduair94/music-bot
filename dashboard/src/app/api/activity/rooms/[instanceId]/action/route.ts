import { errorResponse, fail, json, sessionUser } from "@/lib/activity/http";
import { actOnRoom, isInstanceId, parseAction } from "@/lib/activity/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ instanceId: string }>;
}

/**
 * POST /api/activity/rooms/[instanceId]/action — { type: "setup", setup } |
 * { type: "start" } | { type: "answer", round, choice } | { type: "lobby" }.
 * Answers with the player's fresh view of the room.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const { instanceId } = await params;
  const user = sessionUser(request);
  if (!user) return fail("signed_out", 401);
  if (!isInstanceId(instanceId)) return fail("bad_request", 400);
  const action = parseAction(await request.json().catch(() => null));
  if (!action) return fail("bad_request", 400);
  try {
    return json(await actOnRoom(instanceId, user, action));
  } catch (error) {
    return errorResponse(error);
  }
}
