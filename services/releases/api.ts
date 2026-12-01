import axios from "axios";
import {
  parseAlbumDates,
  parseAppearsOn,
  parseArtistOverview,
  parseArtistSearch,
  parseDiscographyCounts,
  parsePreRelease,
  parseReleaseList,
  type ArtistSummary,
  type DiscographyCounts,
  type ReleasePrecision,
  type ReleaseSummary,
  type ReleaseType
} from "../../shared/releases";
import { spotifyDataBase, spotifyDataHeaders } from "../spotifyData";

/** The API (or Spotify behind it) asked us to slow down; retry after `retryAfterMs`. */
export class ApiBackoff extends Error {
  /** `status`: 429 = we are rate limited (back off everything); 5xx / null (network) = this call failed. */
  constructor(public readonly retryAfterMs: number, public readonly status: number | null = null) {
    super(`Release API backoff for ${Math.round(retryAfterMs / 1000)} s`);
    this.name = "ApiBackoff";
  }
}

export interface AlbumDate {
  date: string | null;
  precision: ReleasePrecision | null;
  type: ReleaseType;
  trackCount: number | null;
}

/** What the watcher, commands and follow flows need from the Spotify API. */
export interface ReleaseSource {
  /** Cached 10 min per query (not a fresh call). `timeoutMs` shortens it (autocomplete: Discord waits 3 s). */
  searchArtists(query: string, limit?: number, timeoutMs?: number): Promise<ArtistSummary[]>;
  artist(artistId: string): Promise<ArtistSummary | null>;
  /** Fresh: release counts, the cheap change detector. */
  counts(artistId: string): Promise<DiscographyCounts | null>;
  /** Fresh: newest albums or singles. */
  latest(artistId: string, list: "albums" | "singles", limit: number): Promise<ReleaseSummary[]>;
  /** Fresh: releases the artist appears on (no dates). */
  appearsOn(artistId: string): Promise<ReleaseSummary[]>;
  albumDates(ids: string[]): Promise<Map<string, AlbumDate>>;
  /** Fresh: the announced (pre-save) release, best effort. */
  preRelease(artistId: string): Promise<ReleaseSummary | null>;
}

export type HttpGet = (
  path: string,
  params: Record<string, string | number>,
  timeoutMs: number
) => Promise<{ status: number; data: unknown; headers: Record<string, string | undefined> }>;

const SEARCH_TTL_MS = 10 * 60_000;
const DEFAULT_RETRY_MS = 5 * 60_000;
const NETWORK_RETRY_MS = 60_000;
const TIMEOUT_MS = 10_000;
const ALBUM_BATCH = 50;

function defaultGet(): HttpGet {
  const http = axios.create({
    // Internal key + proxy when SPOTIFY_API_KEY is set (no shared rate limit), else the keyless origin.
    baseURL: spotifyDataBase(),
    timeout: TIMEOUT_MS,
    headers: spotifyDataHeaders(),
    validateStatus: () => true
  });
  return async (path, params, timeoutMs) => {
    const res = await http.get(path, { params, timeout: timeoutMs });
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(res.headers ?? {})) headers[key.toLowerCase()] = value == null ? undefined : String(value);
    return { status: res.status, data: res.data, headers };
  };
}

function retryAfterMs(headers: Record<string, string | undefined>): number {
  const raw = headers["retry-after"];
  const seconds = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : DEFAULT_RETRY_MS;
}

export function createReleaseSource(get: HttpGet = defaultGet()): ReleaseSource {
  const searchCache = new Map<string, { at: number; value: ArtistSummary[] }>();
  const artistCache = new Map<string, { at: number; value: ArtistSummary | null }>();

  /** Payload on 2xx, null on other 4xx; throws ApiBackoff on 429/5xx and network errors. */
  async function call(path: string, params: Record<string, string | number>, fresh: boolean, timeoutMs = TIMEOUT_MS): Promise<unknown | null> {
    let res;
    try {
      res = await get(path, fresh ? { ...params, cache: "false" } : params, timeoutMs);
    } catch {
      throw new ApiBackoff(NETWORK_RETRY_MS, null);
    }
    if (res.status === 429 || res.status >= 500) throw new ApiBackoff(retryAfterMs(res.headers), res.status);
    if (res.status < 200 || res.status >= 300) return null;
    return res.data;
  }

  return {
    async searchArtists(query, limit = 10, timeoutMs = TIMEOUT_MS) {
      const key = `${query.trim().toLowerCase()}|${limit}`;
      const hit = searchCache.get(key);
      if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.value;
      const value = parseArtistSearch(await call("/search", { q: query.trim(), type: "artists", limit }, false, timeoutMs));
      searchCache.set(key, { at: Date.now(), value });
      if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value as string);
      return value;
    },

    async artist(artistId) {
      const hit = artistCache.get(artistId);
      if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.value;
      const value = parseArtistOverview(await call("/artist_overview", { id: artistId, slim: 1 }, false));
      artistCache.set(artistId, { at: Date.now(), value });
      if (artistCache.size > 500) artistCache.delete(artistCache.keys().next().value as string);
      return value;
    },

    async counts(artistId) {
      return parseDiscographyCounts(await call("/artist_discography_overview", { id: artistId }, true));
    },

    async latest(artistId, list, limit) {
      const path = list === "albums" ? "/artist_albums" : "/artist_singles";
      return parseReleaseList(await call(path, { id: artistId, limit }, true));
    },

    async appearsOn(artistId) {
      return parseAppearsOn(await call("/artist_appears_on", { id: artistId }, true));
    },

    async albumDates(ids) {
      const out = new Map<string, AlbumDate>();
      for (let i = 0; i < ids.length; i += ALBUM_BATCH) {
        const chunk = ids.slice(i, i + ALBUM_BATCH);
        for (const [id, date] of parseAlbumDates(await call("/albums", { ids: chunk.join(",") }, false))) out.set(id, date);
      }
      return out;
    },

    async preRelease(artistId) {
      return parsePreRelease(await call("/artist_overview", { id: artistId, slim: 1 }, true));
    }
  };
}

/**
 * Token bucket for fresh (uncached) upstream calls: `perMinute` tokens,
 * refilled continuously, so bursts never exceed one minute's worth.
 */
export class FreshBudget {
  private tokens: number;
  private last: number;

  constructor(private readonly perMinute: number, private readonly now: () => number = Date.now) {
    this.tokens = perMinute;
    this.last = now();
  }

  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.perMinute, this.tokens + ((t - this.last) * this.perMinute) / 60_000);
    this.last = t;
  }

  tryTake(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  /** Spend tokens for calls already made; the balance may go negative (repaid by the refill). */
  spend(n = 1): void {
    this.refill();
    this.tokens = Math.max(-this.perMinute * 10, this.tokens - n);
  }

  available(): number {
    this.refill();
    return Math.floor(this.tokens);
  }
}
