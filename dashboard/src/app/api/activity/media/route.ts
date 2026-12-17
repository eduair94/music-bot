import { activityConfig } from "@/lib/activity/config";
import { fail } from "@/lib/activity/http";
import { relayImage } from "@/lib/activity/media";
import { readMediaLink } from "@/lib/activity/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/activity/media?u=<base64url>&s=<signature> — a song cover relayed
 * from its CDN (Spotify, Apple, Deezer), so the Activity loads every image
 * from its own origin through Discord's proxy. Only links the server signed
 * (lib/activity/tokens.ts mediaPath) and only those CDNs: not an open proxy.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const target = readMediaLink(url.searchParams.get("u"), url.searchParams.get("s"), activityConfig().secret);
  if (!target) return fail("bad_request", 400);
  const media = await relayImage(target);
  if (!media) return fail("not_found", 404);
  return new Response(media.body, {
    headers: {
      "Content-Type": media.type,
      "Content-Length": String(media.body.byteLength),
      // The link is signed and the image never changes: let browsers and the edge keep it.
      "Cache-Control": "public, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
