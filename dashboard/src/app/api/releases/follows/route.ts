import { isSameOrigin } from "@/lib/admin/guards";
import { followArtist, listFollows, lookupArtist, sessionUserId, unfollowArtist, updateFollow } from "@/lib/releases";
import { parseFollowBody } from "@/lib/releases-input";
import { NextResponse } from "next/server";
import { isSpotifyId, LIMITS, sanitizeFilters } from "../../../../../../shared/releases";

export const dynamic = "force-dynamic";

const crossOrigin = () => NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

async function readBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function GET() {
  const userId = await sessionUserId();
  if (!userId) return unauthorized();
  return NextResponse.json({ follows: await listFollows({ type: "user", id: userId }), limit: LIMITS.personalFollows });
}

/** Follow an artist: `{ artist: id | link, filters? }`. */
export async function POST(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) return crossOrigin();
  const userId = await sessionUserId();
  if (!userId) return unauthorized();
  const input = parseFollowBody(await readBody(request));
  if (!input) return NextResponse.json({ error: "Pick an artist from the search or paste a Spotify artist link" }, { status: 400 });
  const artist = await lookupArtist(input.artistId);
  if (!artist) return NextResponse.json({ error: "Artist not found on Spotify" }, { status: 404 });
  const status = await followArtist({ type: "user", id: userId }, artist, userId, input.filters);
  if (status === "limit") return NextResponse.json({ error: "limit", limit: LIMITS.personalFollows }, { status: 409 });
  const follow = (await listFollows({ type: "user", id: userId })).find((f) => f.artistId === artist.id);
  return NextResponse.json({ follow, status }, { status: status === "added" ? 201 : 200 });
}

/** Change filters or mute: `{ artistId, filters?, muted? }`. */
export async function PATCH(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) return crossOrigin();
  const userId = await sessionUserId();
  if (!userId) return unauthorized();
  const b = (await readBody(request)) as { artistId?: unknown; filters?: unknown; muted?: unknown } | null;
  if (!b || typeof b.artistId !== "string" || !isSpotifyId(b.artistId)) return NextResponse.json({ error: "Invalid artist" }, { status: 400 });
  if (b.muted !== undefined && typeof b.muted !== "boolean") return NextResponse.json({ error: "Invalid muted flag" }, { status: 400 });
  const ok = await updateFollow(
    { type: "user", id: userId },
    b.artistId,
    { filters: b.filters !== undefined ? sanitizeFilters(b.filters) : undefined, muted: b.muted as boolean | undefined }
  );
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Not following" }, { status: 404 });
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) return crossOrigin();
  const userId = await sessionUserId();
  if (!userId) return unauthorized();
  const artistId = new URL(request.url).searchParams.get("artistId") ?? "";
  if (!isSpotifyId(artistId)) return NextResponse.json({ error: "Invalid artist" }, { status: 400 });
  return NextResponse.json({ ok: await unfollowArtist({ type: "user", id: userId }, artistId) });
}
