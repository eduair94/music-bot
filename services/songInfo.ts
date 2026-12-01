/**
 * /songinfo: what Spotify knows about a song, from our Spotify data API —
 * lifetime plays, the artist's monthly listeners and world rank, tempo/key
 * and feel, writers and producers, and the artist's next concert. None of it
 * is in Spotify's public Web API (play counts, monthly listeners, credits) or
 * still open to new apps (audio features).
 */
import { pickBest, SongQuery } from "./songMatch";
import { spotifyData } from "./spotifyData";

export interface SongInfo {
  id: string;
  title: string;
  artists: Array<{ id: string | null; name: string }>;
  album: string | null;
  cover: string | null;
  durationSec: number | null;
  /** Lifetime Spotify plays (0 means fewer than 1,000). */
  plays: number | null;
  features: { tempo: number; key: number; mode: number; energy: number; danceability: number; valence: number } | null;
  writers: string[];
  producers: string[];
  artist: { name: string; monthlyListeners: number | null; followers: number | null; worldRank: number | null } | null;
  concert: { title: string; date: string; city: string | null; url: string | null } | null;
}

const PART_TIMEOUT_MS = 8000;

function idFromUri(uri: string | undefined | null): string | null {
  const m = uri?.match(/:([A-Za-z0-9]{10,40})$/);
  return m ? m[1] : null;
}

function largest(sources: Array<{ url?: string; width?: number | null }> | undefined): string | null {
  const list = (sources ?? []).filter((s) => s?.url);
  if (!list.length) return null;
  return [...list].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url ?? null;
}

interface SearchHit {
  id: string;
  title: string;
  artists: Array<{ id: string | null; name: string }>;
  album: string | null;
  cover: string | null;
  durationSec: number | null;
}

/** Spotify search rows (Pathfinder shape) → hits. */
export function searchHits(response: any): SearchHit[] {
  return (response?.tracks ?? [])
    .map((row: any) => row?.data ?? row)
    .filter((d: any) => d?.id && d?.name && d?.playability?.playable !== false)
    .map((d: any) => ({
      id: String(d.id),
      title: String(d.name),
      artists: (d.artists?.items ?? []).map((a: any) => ({ id: idFromUri(a?.uri), name: String(a?.profile?.name ?? "") })).filter((a: any) => a.name),
      album: d.albumOfTrack?.name ?? null,
      cover: largest(d.albumOfTrack?.coverArt?.sources),
      durationSec: d.duration?.totalMilliseconds ? Math.round(d.duration.totalMilliseconds / 1000) : null
    }));
}

/** The Spotify track for a song: the best-scoring search hit (title, artist, length). */
export async function findSpotifyTrack(song: SongQuery): Promise<SearchHit | null> {
  const q = [song.artist, song.title].filter(Boolean).join(" ").slice(0, 200);
  const hits = searchHits(await spotifyData("search", { q, type: "tracks", limit: 8 }, PART_TIMEOUT_MS));
  const best = pickBest(
    song,
    hits.map((h) => ({ id: h.id, title: h.title, artists: h.artists.map((a) => a.name), durationSec: h.durationSec, thumbnail: h.cover }))
  );
  // Without a checked match, a free-text query still gets Spotify's top hit.
  const id = best?.id ?? (song.durationSec === null && !song.artist ? hits[0]?.id : undefined);
  return hits.find((h) => h.id === id) ?? null;
}

async function part<T>(task: () => Promise<T>): Promise<T | null> {
  try {
    return await task();
  } catch {
    return null;
  }
}

export function creditsOf(response: any): { writers: string[]; producers: string[] } {
  const roles: any[] = response?.roleCredits ?? [];
  const names = (title: RegExp) =>
    roles
      .filter((r) => title.test(String(r?.roleTitle ?? "")))
      .flatMap((r) => (r.artists ?? []).map((a: any) => String(a?.name ?? "")))
      .filter(Boolean);
  return { writers: [...new Set(names(/writ/i))], producers: [...new Set(names(/produc/i))] };
}

export function nextConcertOf(response: any, now = Date.now()): SongInfo["concert"] {
  const concerts: any[] = response?.data?.concerts ?? [];
  const upcoming = concerts
    .filter((c) => c?.startDateIsoString && Date.parse(c.startDateIsoString) > now)
    .sort((a, b) => Date.parse(a.startDateIsoString) - Date.parse(b.startDateIsoString))[0];
  if (!upcoming) return null;
  return { title: String(upcoming.title ?? ""), date: upcoming.startDateIsoString, city: upcoming.city ?? null, url: upcoming.shareUrl ?? null };
}

/** Everything /songinfo shows, or null when the song isn't found on Spotify. Parts that fail are left empty. */
export async function songInfo(song: SongQuery): Promise<SongInfo | null> {
  const hit = await findSpotifyTrack(song);
  if (!hit) return null;
  const artistId = hit.artists[0]?.id ?? null;

  const [count, features, credits, overview, concerts] = await Promise.all([
    part(() => spotifyData("partner/track/count", { id: hit.id }, PART_TIMEOUT_MS)),
    part(() => spotifyData("audio_features", { ids: hit.id }, PART_TIMEOUT_MS)),
    part(() => spotifyData("track_credits", { id: hit.id }, PART_TIMEOUT_MS)),
    artistId ? part(() => spotifyData("artist_overview", { id: artistId, slim: true }, PART_TIMEOUT_MS)) : null,
    artistId ? part(() => spotifyData("partner/artist-concerts", { id: artistId, parsed: true }, PART_TIMEOUT_MS)) : null
  ]);

  const f = features?.audio_features?.[0];
  const stats = overview?.data?.artistUnion?.stats;
  const { writers, producers } = creditsOf(credits);
  return {
    ...hit,
    plays: typeof count?.streams === "number" ? count.streams : null,
    features:
      f && typeof f.tempo === "number"
        ? { tempo: f.tempo, key: f.key, mode: f.mode, energy: f.energy, danceability: f.danceability, valence: f.valence }
        : null,
    writers,
    producers,
    artist: stats
      ? {
          name: overview?.data?.artistUnion?.profile?.name ?? hit.artists[0]?.name ?? "",
          monthlyListeners: typeof stats.monthlyListeners === "number" ? stats.monthlyListeners : null,
          followers: typeof stats.followers === "number" ? stats.followers : null,
          worldRank: typeof stats.worldRank === "number" && stats.worldRank > 0 ? stats.worldRank : null
        }
      : null,
    concert: nextConcertOf(concerts)
  };
}

const PITCHES = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];

export function pitchName(key: number): string | null {
  return key >= 0 && key < 12 ? PITCHES[key] : null;
}

/** 1208249935 → "1.2B", 7379547 → "7.4M", 950 → "950". */
export function compactNumber(n: number, locale = "en"): string {
  try {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
}
