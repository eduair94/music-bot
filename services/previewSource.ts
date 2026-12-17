import axios from "axios";
import type { PreviewTrack } from "./guessLogic";
import { fetchPreviewPool, freshPreview, type GenreKey, type GetJson } from "../shared/previewPools";

export { GENRE_KEYS, isGenreKey, type GenreKey } from "../shared/previewPools";

/**
 * Songs with 30-second preview clips for the guess-the-song game. The sources
 * (Deezer charts and playlists, iTunes Search as the fallback) live in
 * shared/previewPools.ts, shared with the Activity's music quiz; this file
 * gives them the bot's HTTP client and a 10-minute cache per genre.
 */

const HTTP = { timeout: 8000, headers: { "User-Agent": "Mozilla/5.0 (compatible; MusicBot/1.0)" } };
const POOL_TTL_MS = 10 * 60 * 1000;
const pools = new Map<GenreKey, { at: number; tracks: PreviewTrack[] }>();

const getJson: GetJson = async (url, params) => (await axios.get(url, { ...HTTP, params })).data;

/**
 * Songs with previews for a genre (cached for 10 minutes). Empty when every
 * source failed. Never throws.
 */
export async function loadPreviewPool(genre: GenreKey): Promise<PreviewTrack[]> {
  const cached = pools.get(genre);
  if (cached && Date.now() - cached.at < POOL_TTL_MS) return cached.tracks;

  const tracks = await fetchPreviewPool(genre, getJson, (message) => console.warn(`[GuessGame] ${message}`));
  if (tracks.length) pools.set(genre, { at: Date.now(), tracks });
  return tracks;
}

/** A playable preview URL for the track: Deezer links are re-signed (they expire). */
export function freshPreviewUrl(track: PreviewTrack): Promise<string> {
  return freshPreview(track, getJson);
}
