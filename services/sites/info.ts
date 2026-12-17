import { titleFromUrl } from "./sites";

/**
 * yt-dlp's description of a site link (`--dump-single-json --flat-playlist`)
 * as what the player needs: titles, artists, lengths and covers. Each site
 * fills yt-dlp's fields its own way; the rules for picking among them live
 * here, so the extractor never reads yt-dlp's JSON itself.
 *
 * Pure: no player, no network.
 */

export interface SiteEntry {
  url: string;
  title: string;
  /** Artist, channel or uploader ("" when unknown). */
  author: string;
  /** Seconds; null when unknown (a list entry yt-dlp did not open), 0 never. */
  durationSec: number | null;
  thumbnail: string | null;
  /** A live stream: no end, nothing to seek to. */
  live: boolean;
}

export interface SiteListing {
  kind: "item" | "list";
  title: string;
  author: string;
  thumbnail: string | null;
  entries: SiteEntry[];
}

type Json = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

const isHttps = (value: string): boolean => /^https?:\/\/\S+$/i.test(value);

/**
 * The cover to show: https only (Discord shows nothing else). Twitch names
 * the full-size image `-0x0`, which Discord cannot size; ask for 640x360.
 */
export function coverOf(info: Json): string | null {
  const thumbnails = Array.isArray(info.thumbnails) ? (info.thumbnails as Json[]) : [];
  const candidates = [text(info.thumbnail), ...thumbnails.map((t) => text(t?.url)).reverse()];
  const found = candidates.find((url) => /^https:\/\/\S+$/i.test(url));
  return found ? found.replace(/-0x0\.(jpg|jpeg|png|webp)$/i, "-640x360.$1") : null;
}

function durationOf(info: Json): number | null {
  const seconds = Number(info.duration);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
}

function isLive(info: Json): boolean {
  return info.is_live === true || info.live_status === "is_live";
}

/**
 * Title and artist of one recording. Music sites (Bandcamp) give the track
 * and its artist; elsewhere the artist field can be a mix's whole tracklist
 * (Mixcloud), so the channel or uploader names it instead. A live stream's
 * title is its stream title (yt-dlp's own is "<channel> (live) <date>").
 */
function namesOf(info: Json, fallbackUrl: string): { title: string; author: string } {
  const track = text(info.track);
  const author = (track && text(info.artist)) || text(info.channel) || text(info.uploader) || text(info.creator);
  const title = track || (isLive(info) && text(info.description)) || text(info.fulltitle) || text(info.title) || titleFromUrl(fallbackUrl);
  return { title, author };
}

function entryOf(info: Json, url: string, fallback: { author: string; thumbnail: string | null }): SiteEntry {
  const { title, author } = namesOf(info, url);
  const live = isLive(info);
  return {
    url,
    title,
    author: author || fallback.author,
    durationSec: live ? null : durationOf(info),
    thumbnail: coverOf(info) ?? fallback.thumbnail,
    live
  };
}

/**
 * The listing for `requested` (the link as classified, see sites.ts) from
 * yt-dlp's JSON, at most `limit` entries. `entryLink` gives the link to
 * keep for an entry, or null for one the site extractor cannot play on its
 * own (a Bandcamp album lists its tracks; a page listing albums is not
 * taken). Null when nothing playable is in it.
 */
export function parseSiteInfo(json: unknown, requested: string, limit: number, entryLink: (url: string) => string | null = (url) => url): SiteListing | null {
  if (!json || typeof json !== "object") return null;
  const info = json as Json;

  if (info._type !== "playlist") {
    const entry = entryOf(info, requested, { author: "", thumbnail: null });
    return { kind: "item", title: entry.title, author: entry.author, thumbnail: entry.thumbnail, entries: [entry] };
  }

  const listAuthor = text(info.uploader) || text(info.channel) || text(info.uploader_id);
  const listCover = coverOf(info);
  const entries = (Array.isArray(info.entries) ? (info.entries as Json[]) : [])
    .filter((e): e is Json => Boolean(e) && typeof e === "object")
    .map((e) => {
      const listed = text(e.webpage_url) || text(e.url);
      return { e, url: isHttps(listed) ? entryLink(listed) : null };
    })
    .filter((x): x is { e: Json; url: string } => x.url !== null)
    .slice(0, Math.max(1, limit))
    .map(({ e, url }) => entryOf(e, url, { author: listAuthor, thumbnail: listCover }));
  if (!entries.length) return null;
  return { kind: "list", title: text(info.title) || titleFromUrl(requested), author: listAuthor, thumbnail: listCover ?? entries[0].thumbnail, entries };
}
