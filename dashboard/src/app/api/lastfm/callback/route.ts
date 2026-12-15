import { auth } from "@/auth";
import { stateCookieName } from "@/lib/connect-state";
import { connectionsPageUrl, connectStateSecret, loginUrl } from "@/lib/connections";
import { completeLastfmLink } from "@/lib/lastfm-link";
import { LastfmAccount } from "@/lib/models/LastfmAccount";
import { connectToDatabase } from "@/lib/mongodb";
import { NextResponse, type NextRequest } from "next/server";
import { LASTFM_PROVIDER, LASTFM_START_PATH } from "../../../../../../shared/lastfm";
import { getSession, lastfmAvailable, lastfmConfig } from "../../../../../../shared/lastfmServer";
import { encryptToken } from "../../../../../../shared/linkedAccountsServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Redirect and drop the one-time state cookie, whatever the outcome. */
function finish(url: string): NextResponse {
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(stateCookieName(LASTFM_PROVIDER), "", { httpOnly: true, secure: true, sameSite: "lax", path: LASTFM_START_PATH, maxAge: 0 });
  return res;
}

/**
 * GET /api/lastfm/callback?state=…&token=…
 * Last.fm sends the browser back here after the user approved Bypass. Checks
 * the state (cookie, signature, age, signed-in user), swaps the token for a
 * session key, stores it encrypted, and returns to /profile#connections with
 * ?connected=lastfm or ?connectError=<code>&provider=lastfm.
 */
export async function GET(request: NextRequest) {
  const session = await auth();
  const userId = session?.user?.discordId;
  if (!userId) return finish(loginUrl());

  const query = request.nextUrl.searchParams;
  const config = lastfmAvailable() ? lastfmConfig() : null;
  const outcome = await completeLastfmLink({
    userId,
    state: query.get("state"),
    cookie: request.cookies.get(stateCookieName(LASTFM_PROVIDER))?.value,
    token: query.get("token"),
    secret: connectStateSecret(),
    config,
    getSession: (token) => getSession(config!, token),
    save: async (discordId, lastfm) => {
      await connectToDatabase();
      await LastfmAccount.updateOne(
        { userId: discordId, provider: LASTFM_PROVIDER },
        {
          $set: { providerUserId: lastfm.name, displayName: lastfm.name, accessToken: encryptToken(lastfm.key), brokenAt: null },
          // Linking again keeps a pause the user chose.
          $setOnInsert: { scrobbling: true },
        },
        { upsert: true, runValidators: true },
      );
    },
  });

  return finish(
    outcome.ok
      ? connectionsPageUrl({ connected: LASTFM_PROVIDER })
      : connectionsPageUrl({ error: outcome.error, provider: LASTFM_PROVIDER }),
  );
}
