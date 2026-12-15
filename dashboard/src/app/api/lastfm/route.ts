import { auth } from "@/auth";
import { createState, STATE_MAX_AGE_MS, stateCookieName } from "@/lib/connect-state";
import { connectStateSecret, loginUrl } from "@/lib/connections";
import { lastfmStartUrl } from "@/lib/lastfm-link";
import { LastfmAccount } from "@/lib/models/LastfmAccount";
import { connectToDatabase } from "@/lib/mongodb";
import { SITE_URL } from "@/lib/site";
import { NextResponse } from "next/server";
import { LASTFM_PROVIDER, LASTFM_START_PATH } from "../../../../../shared/lastfm";
import { lastfmAvailable, lastfmConfig } from "../../../../../shared/lastfmServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/lastfm
 * Start linking a Last.fm account: a plain link from /lastfm link in Discord
 * and from the profile page. Needs the dashboard sign-in (it binds the link
 * to the Discord user). Signs a CSRF state, keeps it in a short-lived
 * httpOnly cookie and sends the browser to Last.fm's consent page, which
 * comes back to /api/lastfm/callback.
 */
export async function GET() {
  const session = await auth();
  const userId = session?.user?.discordId;
  if (!userId) return NextResponse.redirect(loginUrl());

  const config = lastfmConfig();
  const secret = connectStateSecret();
  if (!config || !secret || !lastfmAvailable()) {
    return NextResponse.json({ error: "Last.fm isn't configured on this dashboard" }, { status: 503 });
  }

  const state = createState(userId, LASTFM_PROVIDER, secret);
  const res = NextResponse.redirect(lastfmStartUrl(config.apiKey, SITE_URL, state));
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(stateCookieName(LASTFM_PROVIDER), state, {
    httpOnly: true,
    secure: true,
    // Lax: Last.fm's redirect back is a top-level GET, which still carries it.
    sameSite: "lax",
    path: LASTFM_START_PATH,
    maxAge: STATE_MAX_AGE_MS / 1000,
  });
  return res;
}

/**
 * DELETE /api/lastfm
 * Unlink: delete the stored session key. Last.fm has no API to revoke one;
 * the user can also remove Bypass at last.fm/settings/applications.
 */
export async function DELETE() {
  const session = await auth();
  const userId = session?.user?.discordId;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    await connectToDatabase();
    const removed = await LastfmAccount.deleteOne({ userId, provider: LASTFM_PROVIDER });
    return NextResponse.json({ success: true, removed: removed.deletedCount > 0 });
  } catch (error) {
    console.error("[lastfm] unlink failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
