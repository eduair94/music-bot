import "server-only";
import { type PreviewTrack } from "../../../../shared/guessLogic";
import { fetchPreviewPool, type GenreKey, type GetJson } from "../../../../shared/previewPools";
import { spotifyDataBase, spotifyDataHeaders } from "../../../../shared/spotifyDataApi";
import { getRedis } from "../redis";
import { type ChartSong, parseChartRows } from "./games/higherLowerLogic";

/**
 * Where the games' songs come from, each cached in Redis so a lobby that
 * plays again (or ten servers playing Rock) costs one fetch:
 *
 * - previews by genre or decade: shared/previewPools.ts (Deezer charts and
 *   playlists, iTunes Search fallback), 10 minutes, like the bot's /guess;
 * - Spotify daily charts with stream counts: our Spotify data API, 1 hour;
 * - lyrics: LRCLIB (keyless, community-run), 7 days, misses included.
 */

const HTTP_TIMEOUT_MS = 8000;
const USER_AGENT = "BypassMusicBot/1.0 (+https://bypassmusicbot.com)";

const POOL_TTL_S = 10 * 60;
const CHART_TTL_S = 60 * 60;
const LYRICS_TTL_S = 7 * 24 * 3600;

const poolKey = (genre: GenreKey) => `activity:pool:${genre}`;
const chartKey = (market: string) => `activity:chart:${market}`;
const lyricsKey = (artist: string, title: string) => `activity:lyrics:${artist.toLowerCase()}|${title.toLowerCase()}`.slice(0, 200);

/** JSON GET with a timeout; throws on network errors and non-2xx answers. */
export const getJson: GetJson = async (url, params) => {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params ?? {})) target.searchParams.set(key, String(value));
  const res = await fetch(target, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${target.hostname} answered ${res.status}`);
  return res.json();
};

async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>, keep: (value: T) => boolean): Promise<T> {
  const redis = getRedis();
  if (redis) {
    try {
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch {
      /* a cache miss */
    }
  }
  const value = await load();
  if (redis && keep(value)) await redis.set(key, JSON.stringify(value), "EX", ttlSeconds).catch(() => undefined);
  return value;
}

/** Songs with previews for a genre or decade; empty when every source failed. */
export function previewPool(genre: GenreKey): Promise<PreviewTrack[]> {
  return cached(
    poolKey(genre),
    POOL_TTL_S,
    () => fetchPreviewPool(genre, getJson, (message) => console.warn(`[activity] ${message}`)),
    (tracks) => tracks.length > 0,
  );
}

/** Today's Spotify Top 200 of a market with stream counts; empty when the API failed. */
export function chartSongs(market: string): Promise<ChartSong[]> {
  return cached(
    chartKey(market),
    CHART_TTL_S,
    async () => {
      try {
        const res = await fetch(
          `${spotifyDataBase()}/top_200_tracks?${new URLSearchParams({ country: market, period: "daily" })}`,
          { headers: spotifyDataHeaders(), signal: AbortSignal.timeout(15_000), cache: "no-store" },
        );
        if (!res.ok) throw new Error(`Spotify data API answered ${res.status}`);
        return parseChartRows(await res.json());
      } catch (error) {
        console.warn(`[activity] Chart ${market} failed:`, (error as Error)?.message ?? error);
        return [];
      }
    },
    (songs) => songs.length > 0,
  );
}

interface LrclibHit {
  instrumental?: boolean;
  plainLyrics?: string | null;
  trackName?: string;
  artistName?: string;
}

/** Plain lyrics of a song from LRCLIB, or null (also cached, so a miss is not asked again for a week). */
export async function lyricsFor(artist: string, title: string): Promise<string | null> {
  const { text } = await cached<{ text: string | null }>(
    lyricsKey(artist, title),
    LYRICS_TTL_S,
    async () => {
      try {
        const hits = (await getJson("https://lrclib.net/api/search", { track_name: title, artist_name: artist })) as LrclibHit[];
        const hit = Array.isArray(hits) ? hits.find((h) => !h.instrumental && typeof h.plainLyrics === "string" && h.plainLyrics.trim()) : undefined;
        return { text: hit?.plainLyrics ?? null };
      } catch (error) {
        console.warn(`[activity] LRCLIB lookup failed:`, (error as Error)?.message ?? error);
        // Not cached: `keep` refuses errors so the next match tries again.
        return { text: null, failed: true } as { text: string | null };
      }
    },
    (value) => !(value as { failed?: boolean }).failed,
  );
  return text;
}
