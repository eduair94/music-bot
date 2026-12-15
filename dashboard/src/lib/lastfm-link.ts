import { verifyState } from "./connect-state";
import type { ConnectErrorCode } from "./connections";
import { LASTFM_CALLBACK_PATH, LASTFM_PROVIDER, lastfmAuthUrl } from "../../../shared/lastfm";
import { LastfmError, type LastfmConfig } from "../../../shared/lastfmServer";

/**
 * Linking a Last.fm account (Last.fm web auth), without I/O of its own so it
 * can be tested: the routes in app/api/lastfm pass in the session user, the
 * cookie, the Last.fm call and the database write.
 *
 * 1. GET /api/lastfm signs a CSRF state bound to the Discord user (the same
 *    connect-state as Spotify / YouTube), keeps it in a cookie and sends the
 *    browser to lastfmStartUrl: Last.fm's consent page, with our callback
 *    carrying the state.
 * 2. Last.fm sends the browser back to /api/lastfm/callback?state=…&token=….
 *    completeLastfmLink checks the state against the cookie and the user,
 *    swaps the token for a session key (auth.getSession) and saves it.
 */

/** Last.fm's consent page, coming back to our callback with `state`. */
export function lastfmStartUrl(apiKey: string, siteUrl: string, state: string): string {
  return lastfmAuthUrl(apiKey, `${siteUrl}${LASTFM_CALLBACK_PATH}?state=${encodeURIComponent(state)}`);
}

export type LastfmLinkOutcome = { ok: true; name: string } | { ok: false; error: ConnectErrorCode };

export async function completeLastfmLink(input: {
  userId: string;
  /** `state` from the callback's query. */
  state: string | null;
  /** The copy kept in the httpOnly cookie. */
  cookie: string | undefined;
  /** `token` Last.fm appended to the callback. */
  token: string | null;
  /** The connect-state HMAC secret (Auth.js secret). */
  secret: string;
  config: LastfmConfig | null;
  getSession(token: string): Promise<{ name: string; key: string }>;
  save(userId: string, session: { name: string; key: string }): Promise<void>;
  now?: number;
}): Promise<LastfmLinkOutcome> {
  const check = verifyState(input.state, input.cookie, {
    userId: input.userId,
    provider: LASTFM_PROVIDER,
    secret: input.secret,
    now: input.now,
  });
  if (!check.ok) {
    console.warn(`[lastfm] callback: state rejected (${check.reason})`);
    return { ok: false, error: "state" };
  }
  if (!input.config) return { ok: false, error: "not_configured" };
  // Last.fm sends nobody back on "No": a callback without a token is a cancelled or broken attempt.
  if (!input.token) return { ok: false, error: "denied" };

  try {
    const session = await input.getSession(input.token);
    await input.save(input.userId, session);
    return { ok: true, name: session.name };
  } catch (error) {
    // 14: the token was never authorized; 15: it expired (they are valid for 60 minutes).
    if (error instanceof LastfmError && error.code === 14) return { ok: false, error: "denied" };
    if (error instanceof LastfmError && error.code === 15) return { ok: false, error: "state" };
    console.error("[lastfm] callback failed:", error instanceof Error ? error.message : "unknown error");
    return { ok: false, error: "failed" };
  }
}
