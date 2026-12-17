import { errorResponse, fail, sessionUser } from "@/lib/activity/http";
import { roundAudio } from "@/lib/activity/media";
import { audioRoundAllowed, isInstanceId } from "@/lib/activity/rooms";
import { loadSecret } from "@/lib/activity/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ instanceId: string }>;
}

/**
 * GET /api/activity/rooms/[instanceId]/audio?m=<matchId>&r=<round> — the
 * quiz round's preview clip, for players of the room, for the round being
 * played or (during a reveal) the next one. The clip's own URL never leaves
 * the server.
 */
export async function GET(request: Request, { params }: RouteContext) {
  const { instanceId } = await params;
  const user = sessionUser(request);
  if (!user) return fail("signed_out", 401);
  const url = new URL(request.url);
  const matchId = url.searchParams.get("m") ?? "";
  const round = Number(url.searchParams.get("r"));
  if (!isInstanceId(instanceId) || !/^[\w-]{8,64}$/.test(matchId) || !Number.isInteger(round) || round < 0) return fail("bad_request", 400);
  try {
    if (!(await audioRoundAllowed(instanceId, user, matchId, round))) return fail("closed", 409);
    const ref = (await loadSecret(matchId))?.audio?.[round];
    if (!ref) return fail("no_audio", 404);
    const media = await roundAudio(`${matchId}:${round}`, ref);
    if (!media) return fail("no_audio", 502);
    return new Response(media.body, {
      headers: { "Content-Type": media.type, "Content-Length": String(media.body.byteLength), "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
