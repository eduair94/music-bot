import { HTTP_AUDIO_USER_AGENT } from "../httpAudioStream";
import { truncate } from "../../utils/format";
import { i18n } from "../../utils/i18n";
import { safeFetch } from "../../utils/safeFetch";
import { TokenBucket } from "../../utils/tokenBucket";
import { TtlCache } from "../../utils/ttlCache";
import { parseFeed, type Feed } from "./feed";

/**
 * Podcasts: shows come from the iTunes Search API (free and keyless; Apple
 * asks for about 20 calls a minute at most, so every answer is cached and
 * calls past that budget are not made: the bot has one directory, so the
 * budget is the whole process's), and
 * their episodes from the show's own RSS feed (cached a few minutes, so the
 * episode autocomplete answers within Discord's 3 seconds while someone
 * types).
 */

export interface Show {
  /** iTunes collection id. */
  id: string;
  title: string;
  author: string;
  feedUrl: string;
  /** https art ("" when none). */
  artwork: string;
  /** Episodes iTunes counts (0 when unknown). */
  episodes: number;
  genre: string;
}

export interface ShowEpisodes extends Feed {
  show: Show;
}

export interface PodcastDirectory {
  /** Shows for the words, best match first; empty when none or iTunes is down. */
  searchShows(term: string, limit: number, timeoutMs?: number): Promise<Show[]>;
  /** A show by iTunes id, or by words (the first match); null when none. */
  show(idOrWords: string, timeoutMs?: number): Promise<Show | null>;
  /** A show and its playable episodes, newest first; null when the show or its feed cannot be read. */
  episodes(idOrWords: string, timeoutMs?: number): Promise<ShowEpisodes | null>;
}

const SEARCH_TTL_MS = 30 * 60_000;
const SHOW_TTL_MS = 24 * 60 * 60_000;
/** A show or words iTunes did not know (yet): asked again after this. */
const MISS_TTL_MS = 5 * 60_000;
/** Apple's guidance: about 20 calls a minute. */
const ITUNES_CALLS_PER_MINUTE = 20;
const FEED_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 8000;
/** Big feeds hold every episode ever (some over 20 MB); the newest ones come first. */
const MAX_FEED_BYTES = 4 * 1024 * 1024;

const ID = /^\d{1,15}$/;

/** An iTunes collection id (what the /podcast autocomplete gives), not words to search for. */
export function isShowId(value: string | null | undefined): boolean {
  return ID.test((value ?? "").trim());
}
const https = (url: unknown): string => (typeof url === "string" && /^https:\/\/\S+$/i.test(url) ? url : "");

function toShow(raw: unknown): Show | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = Number(r.collectionId);
  const feedUrl = typeof r.feedUrl === "string" && /^https?:\/\//i.test(r.feedUrl) ? r.feedUrl : "";
  const title = typeof r.collectionName === "string" ? r.collectionName.trim() : "";
  if (!Number.isFinite(id) || id <= 0 || !feedUrl || !title) return null;
  return {
    id: String(id),
    title,
    author: typeof r.artistName === "string" ? r.artistName.trim() : "",
    feedUrl,
    artwork: https(r.artworkUrl600) || https(r.artworkUrl100),
    episodes: Math.max(0, Number(r.trackCount) || 0),
    genre: typeof r.primaryGenreName === "string" ? r.primaryGenreName : ""
  };
}

/** How a show reads in an autocomplete list: title, author, episode count (100 characters). */
export function showChoiceName(show: Show): string {
  const details = [truncate(show.author, 30), show.episodes ? i18n.__mf("podcasts.episodeCount", { count: show.episodes }) : ""].filter(Boolean).join(" · ");
  const tail = details ? ` · ${details}` : "";
  return `🎙️ ${truncate(show.title, Math.max(20, 100 - 4 - tail.length))}${tail}`.slice(0, 100);
}

/** The first `max` bytes of a body as text (the rest is not downloaded). */
async function readCapped(response: Response, max: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).subarray(0, max).toString("utf8");
}

export interface PodcastDirectoryDeps {
  fetch?: typeof fetch;
  maxFeedBytes?: number;
  /** iTunes calls allowed (default: 20 a minute); a call with no token left fails like iTunes being down. */
  itunesBudget?: TokenBucket;
  now?: () => number;
}

export function createPodcastDirectory(deps: PodcastDirectoryDeps = {}): PodcastDirectory {
  // Feed addresses come from outside: public addresses only (utils/safeFetch.ts).
  const fetchImpl = deps.fetch ?? safeFetch;
  const maxFeedBytes = deps.maxFeedBytes ?? MAX_FEED_BYTES;
  const now = deps.now ?? Date.now;
  const budget = deps.itunesBudget ?? new TokenBucket(ITUNES_CALLS_PER_MINUTE, 60_000, now);
  const searches = new TtlCache<Show[]>(SEARCH_TTL_MS, 500, now);
  const shows = new TtlCache<Show | null>(SHOW_TTL_MS, 1000, now);
  const feeds = new TtlCache<Feed>(FEED_TTL_MS, 100, now);
  const headers = { "User-Agent": HTTP_AUDIO_USER_AGENT };

  async function itunes(path: "search" | "lookup", params: Record<string, string>, timeoutMs: number): Promise<Show[]> {
    if (!budget.take()) throw new Error(`iTunes ${path} skipped: over ${ITUNES_CALLS_PER_MINUTE} calls a minute`);
    const url = new URL(`https://itunes.apple.com/${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await fetchImpl(url.toString(), { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`iTunes ${path} HTTP ${response.status}`);
    const body = (await response.json()) as { results?: unknown[] };
    return (body.results ?? []).map(toShow).filter((s): s is Show => s !== null);
  }

  async function searchShows(term: string, limit: number, timeoutMs = TIMEOUT_MS): Promise<Show[]> {
    const words = term.replace(/\s+/g, " ").trim();
    if (!words) return [];
    try {
      return await searches.remember(
        `${words.toLowerCase()}|${limit}`,
        () => itunes("search", { media: "podcast", entity: "podcast", term: words, limit: String(limit) }, timeoutMs),
        (found) => (found.length ? SEARCH_TTL_MS : MISS_TTL_MS)
      );
    } catch (error) {
      console.warn(`[Podcasts] Search failed: ${(error as Error)?.message ?? error}`);
      return [];
    }
  }

  async function show(idOrWords: string, timeoutMs = TIMEOUT_MS): Promise<Show | null> {
    const value = idOrWords.trim();
    if (!ID.test(value)) return (await searchShows(value, 5, timeoutMs))[0] ?? null;
    try {
      return await shows.remember(
        value,
        async () => (await itunes("lookup", { id: value, entity: "podcast" }, timeoutMs))[0] ?? null,
        (found) => (found ? SHOW_TTL_MS : MISS_TTL_MS)
      );
    } catch (error) {
      console.warn(`[Podcasts] Lookup of ${value} failed: ${(error as Error)?.message ?? error}`);
      return null;
    }
  }

  async function episodes(idOrWords: string, timeoutMs = TIMEOUT_MS): Promise<ShowEpisodes | null> {
    const deadline = Date.now() + timeoutMs;
    const found = await show(idOrWords, timeoutMs);
    if (!found) return null;
    try {
      const feed = await feeds.remember(found.id, async () => {
        const response = await fetchImpl(found.feedUrl, {
          headers: { ...headers, Accept: "application/rss+xml, application/xml, text/xml, */*" },
          signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now()))
        });
        if (!response.ok) throw new Error(`feed HTTP ${response.status}`);
        return parseFeed(await readCapped(response, maxFeedBytes));
      });
      return { ...feed, image: feed.image || found.artwork, show: found };
    } catch (error) {
      console.warn(`[Podcasts] Feed of ${found.id} failed: ${(error as Error)?.message ?? error}`);
      return null;
    }
  }

  return { searchShows, show, episodes };
}

/** The bot's directory (one cache for the command, its autocomplete and the extractor). */
export const podcastDirectory = createPodcastDirectory();
