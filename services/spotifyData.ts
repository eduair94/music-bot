import axios from "axios";

/**
 * Our Spotify data API (spotify.checkleaked.cc, trustpilot repo): catalogue,
 * charts, play counts, lyrics, credits and more with one key, no OAuth.
 *
 * With SPOTIFY_API_KEY (the bot's internal unlimited key, box83 .env) calls go
 * through the authenticated proxy; without it, to the origin the bot used
 * before the key existed. SPOTIFY_DATA_URL overrides the base URL.
 */
export const SPOTIFY_PROXY_URL = "https://spotify-proxy.checkleaked.cc/spotify-data";
export const SPOTIFY_ORIGIN_URL = "https://trustpilot.digitalshopuy.com/spotify-data";
/** Public pages of the API (track stats, charts); linked from the bot. */
export const SPOTIFY_DATA_SITE = "https://spotify.checkleaked.cc";

function apiKey(): string {
  return process.env.SPOTIFY_API_KEY?.trim() || "";
}

export function spotifyDataBase(): string {
  return (process.env.SPOTIFY_DATA_URL?.trim() || (apiKey() ? SPOTIFY_PROXY_URL : SPOTIFY_ORIGIN_URL)).replace(/\/$/, "");
}

/** Headers for a call to spotifyDataBase(). */
export function spotifyDataHeaders(): Record<string, string> {
  const key = apiKey();
  return { "User-Agent": "BypassMusicBot", ...(key ? { "x-rapidapi-key": key } : {}) };
}

const http = axios.create({ timeout: 10000 });

/** GET <base>/<path>; throws on HTTP errors (axios). */
export async function spotifyData<T = any>(path: string, params?: Record<string, unknown>, timeoutMs = 10000): Promise<T> {
  const { data } = await http.get(`${spotifyDataBase()}/${path.replace(/^\//, "")}`, {
    params,
    timeout: timeoutMs,
    headers: spotifyDataHeaders()
  });
  return data as T;
}
