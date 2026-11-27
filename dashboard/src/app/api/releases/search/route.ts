import { lookupArtist, searchArtists, sessionUserId } from "@/lib/releases";
import { resolveArtistQuery } from "@/lib/releases-input";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Spotify artist search for the follow box. */
export async function GET(request: Request) {
  if (!(await sessionUserId())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2 || q.length > 100) return NextResponse.json({ error: "Query must be 2-100 characters" }, { status: 400 });
  return NextResponse.json({ artists: await resolveArtistQuery(q, { search: searchArtists, lookup: lookupArtist }) });
}
