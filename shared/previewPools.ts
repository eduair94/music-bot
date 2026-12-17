import { dedupeTracks, type PreviewTrack } from "./guessLogic";

/**
 * Where songs with 30-second preview clips come from, by genre or decade:
 * keyless Deezer charts and playlists first, iTunes Search as the fallback.
 * Shared by the bot's /guess (services/previewSource.ts) and the Activity's
 * music quiz (dashboard), which each bring their own HTTP client and cache.
 *
 * Deezer preview URLs are signed and expire ~15 minutes after the listing was
 * fetched; `deezerPreviewUrl` re-signs one right before it plays.
 */

export const GENRE_KEYS = ["top", "pop", "rock", "hiphop", "latin", "electronic", "80s", "90s", "2000s"] as const;
export type GenreKey = (typeof GENRE_KEYS)[number];

export function isGenreKey(value: string | null | undefined): value is GenreKey {
  return Boolean(value && (GENRE_KEYS as readonly string[]).includes(value));
}

/** GET a JSON document; throws on HTTP or network errors. Each side passes its own client. */
export type GetJson = (url: string, params?: Record<string, string | number>) => Promise<any>;

interface GenreSource {
  /** Deezer chart id (0 = all genres; others from https://api.deezer.com/genre). */
  deezerChart?: number;
  /** A curated Deezer playlist. */
  deezerPlaylist?: number;
  /** Deezer playlist search used when the curated playlist is gone. */
  deezerSearch?: string;
  /** iTunes Search fallback. */
  itunesTerm: string;
  itunesGenre?: boolean;
}

const GENRES: Record<GenreKey, GenreSource> = {
  top: { deezerChart: 0, itunesTerm: "top hits" },
  pop: { deezerChart: 132, itunesTerm: "pop", itunesGenre: true },
  rock: { deezerChart: 152, itunesTerm: "rock", itunesGenre: true },
  hiphop: { deezerChart: 116, itunesTerm: "hip-hop/rap", itunesGenre: true },
  latin: { deezerChart: 197, itunesTerm: "latino", itunesGenre: true },
  electronic: { deezerChart: 106, itunesTerm: "dance", itunesGenre: true },
  // "80s/90s/2000s HITS" playlists curated by Filtr (Sony Music) on Deezer.
  "80s": { deezerPlaylist: 1321696237, deezerSearch: "80s hits", itunesTerm: "80s hits" },
  "90s": { deezerPlaylist: 1319830927, deezerSearch: "90s hits", itunesTerm: "90s hits" },
  "2000s": { deezerPlaylist: 1318937087, deezerSearch: "2000s hits", itunesTerm: "2000s hits" }
};

const DEEZER = "https://api.deezer.com";
const ITUNES_SEARCH = "https://itunes.apple.com/search";
/** Enough songs for a long game plus decoys. */
export const ENOUGH_TRACKS = 40;

interface DeezerTrack {
  id?: number;
  title?: string;
  title_short?: string;
  preview?: string;
  readable?: boolean;
  artist?: { name?: string };
  album?: { cover_xl?: string; cover_big?: string; cover_medium?: string };
}

/** Deezer tracks with a preview and an artist, as preview tracks. */
export function fromDeezer(items: DeezerTrack[] | undefined): PreviewTrack[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((t) => t && t.id && t.preview && t.readable !== false && t.artist?.name)
    .map((t) => {
      const cover = t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium;
      return {
        id: `dz:${t.id}`,
        title: t.title_short || t.title || "",
        artist: t.artist!.name!,
        preview: t.preview!,
        source: "deezer" as const,
        deezerId: t.id,
        ...(cover ? { cover } : {})
      };
    });
}

/** iTunes Search results that are songs with a preview, as preview tracks (600 px covers). */
export function fromItunes(results: unknown): PreviewTrack[] {
  if (!Array.isArray(results)) return [];
  return results
    .filter((r) => r?.kind === "song" && r.previewUrl && r.trackName && r.artistName)
    .map((r) => {
      const art = typeof r.artworkUrl100 === "string" ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, "/600x600bb.") : "";
      return {
        id: `it:${r.trackId}`,
        title: String(r.trackCensoredName || r.trackName),
        artist: String(r.artistName),
        preview: String(r.previewUrl),
        source: "itunes" as const,
        ...(art ? { cover: art } : {})
      };
    });
}

async function deezerGet(getJson: GetJson, path: string, params: Record<string, string | number> = {}): Promise<any> {
  const data = await getJson(`${DEEZER}${path}`, params);
  if (data?.error) throw new Error(`Deezer: ${data.error.message ?? data.error.type ?? "error"}`);
  return data;
}

async function deezerPool(getJson: GetJson, source: GenreSource): Promise<PreviewTrack[]> {
  if (source.deezerChart !== undefined) {
    const data = await deezerGet(getJson, `/chart/${source.deezerChart}/tracks`, { limit: 100 });
    return fromDeezer(data?.data);
  }
  if (source.deezerPlaylist) {
    try {
      const data = await deezerGet(getJson, `/playlist/${source.deezerPlaylist}/tracks`, { limit: 200 });
      const tracks = fromDeezer(data?.data);
      if (tracks.length >= ENOUGH_TRACKS) return tracks;
    } catch {
      /* playlist removed: search below */
    }
  }
  if (source.deezerSearch) {
    const found = await deezerGet(getJson, "/search/playlist", { q: source.deezerSearch, limit: 10 });
    const best = (found?.data ?? [])
      .filter((p: { nb_tracks?: number }) => (p.nb_tracks ?? 0) >= ENOUGH_TRACKS)
      .sort((a: { nb_tracks?: number }, b: { nb_tracks?: number }) => (b.nb_tracks ?? 0) - (a.nb_tracks ?? 0))[0];
    if (best?.id) {
      const data = await deezerGet(getJson, `/playlist/${best.id}/tracks`, { limit: 200 });
      return fromDeezer(data?.data);
    }
  }
  return [];
}

async function itunesPool(getJson: GetJson, source: GenreSource): Promise<PreviewTrack[]> {
  const params: Record<string, string | number> = {
    term: source.itunesTerm,
    media: "music",
    entity: "song",
    limit: 200
  };
  if (source.itunesGenre) params.attribute = "genreTerm";
  const data = await getJson(ITUNES_SEARCH, params);
  return fromItunes(data?.results);
}

/**
 * Songs with previews for a genre or decade, deduplicated: Deezer first, topped
 * up from iTunes when Deezer gives fewer than ENOUGH_TRACKS. Empty when every
 * source failed. Never throws; `warn` hears about each failed source.
 */
export async function fetchPreviewPool(
  genre: GenreKey,
  getJson: GetJson,
  warn: (message: string) => void = () => undefined
): Promise<PreviewTrack[]> {
  const source = GENRES[genre];
  let tracks: PreviewTrack[] = [];
  try {
    tracks = dedupeTracks(await deezerPool(getJson, source));
  } catch (error) {
    warn(`Deezer pool for ${genre} failed: ${(error as Error)?.message ?? error}`);
  }
  if (tracks.length < ENOUGH_TRACKS) {
    try {
      tracks = dedupeTracks([...tracks, ...(await itunesPool(getJson, source))]);
    } catch (error) {
      warn(`iTunes pool for ${genre} failed: ${(error as Error)?.message ?? error}`);
    }
  }
  return tracks;
}

/** A playable preview URL for the track: Deezer links are re-signed (they expire). Never throws. */
export async function freshPreview(track: PreviewTrack, getJson: GetJson): Promise<string> {
  if (track.source !== "deezer" || !track.deezerId) return track.preview;
  try {
    const data = await deezerGet(getJson, `/track/${track.deezerId}`);
    return typeof data?.preview === "string" && data.preview ? data.preview : track.preview;
  } catch {
    return track.preview;
  }
}
