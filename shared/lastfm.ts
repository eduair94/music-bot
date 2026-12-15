/**
 * Last.fm scrobbling, shared by the bot and the dashboard. Browser-safe: no
 * Node imports here. The signed API calls live in shared/lastfmServer.ts.
 *
 * A Discord user links their Last.fm account on the site (Last.fm web auth:
 * the dashboard's /api/lastfm sends them to last.fm, /api/lastfm/callback
 * swaps the token for a session key). The session key is stored encrypted
 * in the same `linkedaccounts` collection as the Spotify / YouTube
 * connections, as a document with provider "lastfm", and the bot reads it
 * to scrobble the songs that user hears in voice.
 *
 * Last.fm session keys never expire; one stops working only when the user
 * removes Bypass on last.fm (settings → applications). The bot then marks
 * the link broken (`brokenAt`) and the user has to link again.
 */

/** `provider` of a Last.fm document in `linkedaccounts`. Not a LinkProvider: Last.fm has no playlists to play. */
export const LASTFM_PROVIDER = "lastfm" as const;

/** Site route that starts linking (a plain link; needs the dashboard sign-in). */
export const LASTFM_START_PATH = "/api/lastfm";

/** Site route Last.fm sends the browser back to (with ?state from us and &token from Last.fm). */
export const LASTFM_CALLBACK_PATH = "/api/lastfm/callback";

/** Last.fm's web auth page. */
export const LASTFM_AUTH_URL = "https://www.last.fm/api/auth/";

/** Where a user removes Bypass's access on Last.fm. */
export const LASTFM_APPS_URL = "https://www.last.fm/settings/applications";

/** A linked Last.fm account, as stored in `linkedaccounts`. */
export interface LastfmAccountDoc {
  /** Discord user id. Unique together with `provider`. */
  userId: string;
  provider: typeof LASTFM_PROVIDER;
  /** Last.fm username (Last.fm has no other stable id). */
  providerUserId: string;
  displayName: string;
  /** The session key, encrypted like the other connections' tokens ("v1.<iv>.<tag>.<ciphertext>"). */
  accessToken: string;
  /** Off = linked but not scrobbling (/lastfm scrobbling). */
  scrobbling: boolean;
  /** When Last.fm refused the session key (error 9): the user must link again. */
  brokenAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Last.fm's web auth URL. `callbackUrl` may carry its own query (our signed
 * state); Last.fm appends `&token=…` to it.
 */
export function lastfmAuthUrl(apiKey: string, callbackUrl: string): string {
  return `${LASTFM_AUTH_URL}?${new URLSearchParams({ api_key: apiKey, cb: callbackUrl }).toString()}`;
}
