/**
 * Reading Tidal links without a Tidal account or API key (services/
 * linkBridge.ts plays them as their YouTube matches, like Apple Music and
 * Deezer).
 *
 * Tidal's public pages carry what a song needs, keyless:
 *  - a track page (tidal.com/track/<id>) has a schema.org MusicRecording in
 *    JSON-LD: name, artists, ISO 8601 length, cover;
 *  - an artist page has a MusicGroup with the artist's name (its songs are
 *    looked up on Deezer, see linkBridge.ts);
 *  - album and playlist pages name only the collection, but the embed player
 *    (embed.tidal.com/albums/<id>, /playlists/<uuid>) is rendered on the
 *    server with every song: `<list-item product-type="track">` holding the
 *    title, artists and length, and a media-session table with each song's
 *    cover. A playlist embed lists its first 50 songs.
 *
 * Mixes (tidal.com/mix/<id>) are made per listener and have no public page
 * or embed: they need Tidal's API, so they are not read.
 *
 * Pure: no network.
 */

export type TidalType = "track" | "album" | "playlist" | "artist" | "mix" | "video";

export interface TidalLink {
  type: TidalType;
  id: string;
  /** The link to fetch and keep (tidal.com/<type>/<id>). */
  url: string;
}

export interface TidalSong {
  title: string;
  artist: string;
  durationSec: number | null;
  thumbnail: string | null;
}

export interface TidalCollection {
  title: string;
  /** The album's artist, or the playlist's owner. */
  author: string;
  thumbnail: string | null;
  songs: TidalSong[];
}

/** Songs a playlist's embed page lists (the rest needs Tidal's API). */
export const TIDAL_EMBED_PLAYLIST_SONGS = 50;

const HOSTS = new Set(["tidal.com", "www.tidal.com", "listen.tidal.com", "embed.tidal.com"]);
/** tidal.link short links redirect to tidal.com. */
export const TIDAL_SHORT_HOST = "tidal.link";

const TYPES: Record<string, TidalType> = {
  track: "track",
  tracks: "track",
  album: "album",
  albums: "album",
  playlist: "playlist",
  playlists: "playlist",
  artist: "artist",
  artists: "artist",
  mix: "mix",
  mixes: "mix",
  video: "video",
  videos: "video"
};

export function isTidalHost(host: string): boolean {
  const lower = host.toLowerCase();
  return HOSTS.has(lower) || lower === TIDAL_SHORT_HOST;
}

/**
 * What a tidal.com, listen.tidal.com or embed.tidal.com link names:
 *   /browse/track/77646168, /track/77646168, /album/<slug>/77646153,
 *   /album/77646153/track/77646168 (a song of the album), /playlist/<uuid>,
 *   /artist/<slug>/7345430, /mix/<hex>, /video/<id>.
 * Null for anything else (and for tidal.link, which must be followed first).
 */
export function parseTidalUrl(url: URL): TidalLink | null {
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0]?.toLowerCase() === "browse") parts.shift();
  // Share links end in "/u".
  if (parts.length > 2 && parts[parts.length - 1] === "u") parts.pop();
  // An album link that points at one of its songs plays that song.
  const songOfAlbum = parts.findIndex((part, i) => i > 0 && part.toLowerCase() === "track");
  const segments = songOfAlbum > 0 ? parts.slice(songOfAlbum) : parts;
  const type = TYPES[segments[0]?.toLowerCase() ?? ""];
  if (!type) return null;
  // The id is the last segment (artist and album links may carry a name slug before it).
  const id = segments.length >= 2 ? segments[segments.length - 1] : "";
  const valid = type === "playlist" ? /^[0-9a-f-]{36}$/i.test(id) : type === "mix" ? /^[0-9a-f]{10,40}$/i.test(id) : /^\d+$/.test(id);
  if (!valid || segments.length > 3) return null;
  return { type, id, url: `https://tidal.com/${type}/${id}` };
}

/** The embed player page that lists an album's or a playlist's songs. */
export function tidalEmbedUrl(link: TidalLink): string | null {
  if (link.type === "album") return `https://embed.tidal.com/albums/${link.id}`;
  if (link.type === "playlist") return `https://embed.tidal.com/playlists/${link.id}`;
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text of an HTML fragment: tags dropped, entities decoded, spaces folded. */
export function htmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") {
        const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** "PT3M34S" / "PT1H2M" → seconds; null when it is no ISO 8601 length. */
export function isoDurationSeconds(value: unknown): number | null {
  const match = typeof value === "string" ? value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i) : null;
  if (!match) return null;
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Math.round(Number(match[3] ?? 0));
  return seconds > 0 ? seconds : null;
}

/** "3:57" / "1:02:03" → seconds. */
function clockSeconds(value: string): number | null {
  const parts = value.trim().split(":").map(Number);
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  const seconds = parts.reduce((total, n) => total * 60 + n, 0);
  return seconds > 0 ? seconds : null;
}

function https(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("https://") ? value : null;
}

/** The schema.org objects of a page's JSON-LD scripts. */
function jsonLd(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  for (const match of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const value = JSON.parse(match[1]);
      for (const item of Array.isArray(value) ? value : [value]) if (item && typeof item === "object") found.push(item);
    } catch {
      /* a broken block: skip it */
    }
  }
  return found;
}

function names(value: unknown): string {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list
    .map((item) => (typeof item === "string" ? item : typeof (item as { name?: unknown })?.name === "string" ? (item as { name: string }).name : ""))
    .filter(Boolean)
    .join(", ");
}

/** A track page's song (its MusicRecording), or null. */
export function parseTidalTrackPage(html: string): TidalSong | null {
  const recording = jsonLd(html).find((item) => item["@type"] === "MusicRecording");
  const title = typeof recording?.name === "string" ? recording.name.trim() : "";
  if (!recording || !title) return null;
  return {
    title,
    artist: names(recording.byArtist),
    durationSec: isoDurationSeconds(recording.duration),
    thumbnail: https(recording.image)
  };
}

/** An artist page's name (its MusicGroup / Person), or null. */
export function parseTidalArtistName(html: string): string | null {
  const artist = jsonLd(html).find((item) => item["@type"] === "MusicGroup" || item["@type"] === "Person");
  const name = typeof artist?.name === "string" ? artist.name.trim() : "";
  return name || null;
}

interface SessionEntry {
  artist?: string;
  artwork?: { sizes?: string; src?: string }[];
}

/** The embed page's `tidalMediaSessionMetadata` table: song id → its artist and cover sizes. */
function sessionTable(html: string): Record<string, SessionEntry> {
  const start = html.indexOf("tidalMediaSessionMetadata=");
  if (start < 0) return {};
  // The object runs to the end of its statement: find its closing brace by depth (strings included).
  const from = html.indexOf("{", start);
  let depth = 0;
  let inString = false;
  for (let i = from; i >= 0 && i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(from, i + 1));
      } catch {
        return {};
      }
    }
  }
  return {};
}

/** Covers bigger than this are only heavier for the panel. */
const MAX_COVER_PX = 640;

/** The largest cover of a media-session entry, at most MAX_COVER_PX. */
function largestArtwork(entry: SessionEntry | undefined): string | null {
  const sized = (entry?.artwork ?? [])
    .map((art) => ({ src: https(art?.src), width: Number(String(art?.sizes ?? "").split("x")[0]) || 0 }))
    .filter((art): art is { src: string; width: number } => art.src !== null && art.width <= MAX_COVER_PX);
  sized.sort((a, b) => b.width - a.width);
  return sized[0]?.src ?? null;
}

/** The largest picture of the embed page's cover (its `<img class="cover-art" srcset>`), at most MAX_COVER_PX. */
function coverArt(html: string): string | null {
  const srcset = html.match(/<img[^>]*class="cover-art"[^>]*srcset="([^"]+)"/i)?.[1] ?? "";
  const sized = srcset
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .map(([src, width]) => ({ src: https(src), width: parseInt(width ?? "", 10) || 0 }))
    .filter((art): art is { src: string; width: number } => art.src !== null && art.width <= MAX_COVER_PX);
  sized.sort((a, b) => b.width - a.width);
  return sized[0]?.src ?? null;
}

function slot(item: string, name: string, tag = "span"): string {
  const match = item.match(new RegExp(`<${tag}[^>]*slot="${name}"[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? match[1] : "";
}

/**
 * The songs of an album's or playlist's embed page, with the collection's
 * name, artist and cover; null when it lists none.
 */
export function parseTidalEmbed(html: string): TidalCollection | null {
  const covers = sessionTable(html);
  const header = (cls: string): string => htmlText(html.match(new RegExp(`class="${cls}"[^>]*>([\\s\\S]*?)</(?:h1|span|div)>`, "i"))?.[1] ?? "");
  const author = header("media-artist");
  const songs: TidalSong[] = [];
  for (const match of html.matchAll(/<list-item\b([^>]*)>([\s\S]*?)<\/list-item>/gi)) {
    const [, attributes, item] = match;
    if (!/product-type="track"/i.test(attributes)) continue;
    const title = htmlText(slot(item, "title"));
    if (!title) continue;
    // Several artists are one link each.
    const artistHtml = slot(item, "artist");
    const linked = [...artistHtml.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((a) => htmlText(a[1])).filter(Boolean);
    const id = attributes.match(/product-id="(\d+)"/i)?.[1] ?? "";
    songs.push({
      title,
      // An album embed leaves its songs' artist out: the media session (or the album) names it.
      artist: linked.length ? linked.join(", ") : htmlText(artistHtml) || covers[id]?.artist?.trim() || author,
      durationSec: clockSeconds(htmlText(slot(item, "duration", "time"))),
      thumbnail: largestArtwork(covers[id])
    });
  }
  if (!songs.length) return null;
  return {
    title: header("media-album") || "Tidal",
    author,
    thumbnail: coverArt(html) ?? songs.find((song) => song.thumbnail)?.thumbnail ?? null,
    songs
  };
}
