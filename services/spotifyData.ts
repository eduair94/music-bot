import axios from "axios";
import { spotifyDataBase, spotifyDataHeaders } from "../shared/spotifyDataApi";

export { SPOTIFY_DATA_SITE, SPOTIFY_ORIGIN_URL, SPOTIFY_PROXY_URL, spotifyDataBase, spotifyDataHeaders } from "../shared/spotifyDataApi";

/**
 * Our Spotify data API (spotify.checkleaked.cc, trustpilot repo): catalogue,
 * charts, play counts, lyrics, credits and more with one key, no OAuth. Base
 * URL and key: shared/spotifyDataApi.ts (the dashboard reads the same API).
 */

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
