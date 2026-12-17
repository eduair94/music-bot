/**
 * Where our Spotify data API (spotify.checkleaked.cc, trustpilot repo) answers
 * and with which key, for the bot (services/spotifyData.ts) and the dashboard
 * (the Activity's Higher or Lower reads the daily charts).
 *
 * With SPOTIFY_API_KEY (the internal unlimited key) calls go through the
 * authenticated proxy; without it, to the origin the bot used before the key
 * existed. SPOTIFY_DATA_URL overrides the base URL.
 */
export const SPOTIFY_PROXY_URL = "https://spotify-proxy.checkleaked.cc/spotify-data";
export const SPOTIFY_ORIGIN_URL = "https://trustpilot.digitalshopuy.com/spotify-data";
/** Public pages of the API (track stats, charts); linked from the bot. */
export const SPOTIFY_DATA_SITE = "https://spotify.checkleaked.cc";

function apiKey(): string {
  return process.env.SPOTIFY_API_KEY?.trim() || "";
}

export function spotifyDataBase(): string {
  return (process.env.SPOTIFY_DATA_URL?.trim() || (apiKey() ? SPOTIFY_PROXY_URL : SPOTIFY_ORIGIN_URL)).replace(
    /\/$/,
    ""
  );
}

/** Headers for a call to spotifyDataBase(). */
export function spotifyDataHeaders(): Record<string, string> {
  const key = apiKey();
  return { "User-Agent": "BypassMusicBot", ...(key ? { "x-rapidapi-key": key } : {}) };
}
