import { fail } from "@/lib/activity/http";
import { relayImage } from "@/lib/activity/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USER_ID = /^\d{15,25}$/;
const AVATAR_HASH = /^(?:a_)?[0-9a-f]{32}$/;

/**
 * GET /api/activity/avatar?u=<user id>&h=<avatar hash> — a player's Discord
 * avatar (64 px) relayed from cdn.discordapp.com, which Discord's Activity
 * sandbox does not let the page load directly. Only well-formed ids and
 * hashes: the URL is built here, never taken from the request.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const userId = url.searchParams.get("u") ?? "";
  const hash = url.searchParams.get("h") ?? "";
  if (!USER_ID.test(userId) || !AVATAR_HASH.test(hash)) return fail("bad_request", 400);
  const media = await relayImage(`https://cdn.discordapp.com/avatars/${userId}/${hash}.webp?size=64`);
  if (!media) return fail("not_found", 404);
  return new Response(media.body, {
    headers: {
      "Content-Type": media.type,
      "Content-Length": String(media.body.byteLength),
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
