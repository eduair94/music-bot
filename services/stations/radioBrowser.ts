import { HTTP_AUDIO_USER_AGENT } from "../httpAudioStream";
import { truncate } from "../../utils/format";
import { safeFetch } from "../../utils/safeFetch";
import { TtlCache } from "../../utils/ttlCache";

/**
 * radio-browser.info: a free, keyless, community directory of internet radio
 * stations. Following its API guidelines (https://api.radio-browser.info):
 *  - the API runs on several servers; the list comes from
 *    all.api.radio-browser.info and one is picked at random (the round-robin
 *    name itself when the list cannot be read), the next one on a failure;
 *  - every request says who we are in its User-Agent;
 *  - a station played is reported as a click (`/json/url/<uuid>`), which is
 *    how the directory ranks stations.
 * Only stations that passed the directory's last check and stream over
 * https are offered, and HLS playlists are left out (FFmpeg reads our
 * stream from a pipe, which cannot follow a playlist).
 */

export interface Station {
  id: string;
  name: string;
  /** What to stream (the directory's resolved address). */
  streamUrl: string;
  homepage: string;
  /** Logo for the panel ("" when it has none Discord can show). */
  favicon: string;
  country: string;
  countryCode: string;
  tags: string[];
  codec: string;
  /** kbps; 0 when unknown. */
  bitrate: number;
}

export interface StationSearch {
  name?: string;
  /** ISO code ("DE") or English name ("Germany"). */
  country?: string;
  /** A state, province or region as the directory names it ("Bayern", "California"); some stations list their city here. */
  state?: string;
  tag?: string;
  /** Any station that matches, picked at random, instead of the most listened. */
  random?: boolean;
}

export interface CountryOption {
  name: string;
  code: string;
  stations: number;
}

export interface TagOption {
  name: string;
  stations: number;
}

export interface StateOption {
  name: string;
  /** ISO code of its country. */
  countryCode: string;
  stations: number;
}

export interface RadioBrowser {
  /** Playable stations for a search, most listened first (or in random order). Empty when nothing matched or the API is down. */
  search(query: StationSearch, limit: number, timeoutMs?: number): Promise<Station[]>;
  /** A station by uuid, or null (unknown, no longer playable, or the API is down). */
  byId(id: string, timeoutMs?: number): Promise<Station | null>;
  /** Tell the directory a station was played. Never throws. */
  click(id: string): Promise<void>;
  /** Countries whose name or code matches `typed`, most stations first. */
  countries(typed: string, timeoutMs?: number): Promise<CountryOption[]>;
  /** Genres (tags) containing `typed`, most stations first. */
  tags(typed: string, timeoutMs?: number): Promise<TagOption[]>;
  /** States (regions) containing `typed`, of one country (ISO code) when given, most stations first. */
  states(typed: string, countryCode?: string, timeoutMs?: number): Promise<StateOption[]>;
}

const ROUND_ROBIN = "all.api.radio-browser.info";
const SERVERS_TTL_MS = 60 * 60_000;
const SEARCH_TTL_MS = 10 * 60_000;
const LISTS_TTL_MS = 24 * 60 * 60_000;
const TIMEOUT_MS = 8000;

const isHttps = (url: unknown): url is string => typeof url === "string" && /^https:\/\/\S+$/i.test(url.trim());

/** A directory entry as a station we can play, or null when we cannot (see the module comment). */
export function toStation(raw: unknown): Station | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.stationuuid === "string" ? r.stationuuid : "";
  const name = typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "";
  const streamUrl = isHttps(r.url_resolved) ? r.url_resolved.trim() : isHttps(r.url) && !r.url_resolved ? r.url.trim() : "";
  if (!id || !name || !streamUrl || Number(r.lastcheckok) !== 1 || Number(r.hls) === 1) return null;
  // Discord shows https images only, and no SVG.
  const favicon = isHttps(r.favicon) && !/\.svg(\?|$)/i.test(r.favicon) ? r.favicon.trim() : "";
  return {
    id,
    name,
    streamUrl,
    homepage: isHttps(r.homepage) ? r.homepage.trim() : "",
    favicon,
    country: typeof r.country === "string" ? r.country.trim() : "",
    countryCode: typeof r.countrycode === "string" ? r.countrycode.trim().toUpperCase() : "",
    tags:
      typeof r.tags === "string"
        ? r.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
    codec: typeof r.codec === "string" ? r.codec : "",
    bitrate: Math.max(0, Number(r.bitrate) || 0)
  };
}

/** How a station reads in an autocomplete list: name, then country, first genre and bitrate (100 characters). */
export function stationChoiceName(station: Station): string {
  const details = [station.country, station.tags[0], station.bitrate ? `${station.bitrate} kbps` : ""].filter(Boolean).join(" · ");
  const tail = details ? ` · ${details}` : "";
  return `📻 ${truncate(station.name, Math.max(20, 100 - 3 - tail.length))}${tail}`.slice(0, 100);
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface RadioBrowserDeps {
  fetch?: typeof fetch;
  random?: () => number;
}

export function createRadioBrowser(deps: RadioBrowserDeps = {}): RadioBrowser {
  const fetchImpl = deps.fetch ?? safeFetch;
  const random = deps.random ?? Math.random;
  const serverList = new TtlCache<string[]>(SERVERS_TTL_MS, 1);
  const searches = new TtlCache<Station[]>(SEARCH_TTL_MS, 500);
  const lists = new TtlCache<unknown[]>(LISTS_TTL_MS, 4);

  const headers = { "User-Agent": HTTP_AUDIO_USER_AGENT, Accept: "application/json" };

  async function servers(): Promise<string[]> {
    return serverList
      .remember("all", async () => {
        const response = await fetchImpl(`https://${ROUND_ROBIN}/json/servers`, { headers, signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error(`server list HTTP ${response.status}`);
        const names = ((await response.json()) as Array<{ name?: unknown }>)
          .map((s) => (typeof s?.name === "string" ? s.name : ""))
          .filter((n) => n.endsWith(".api.radio-browser.info"));
        if (!names.length) throw new Error("empty server list");
        return [...new Set(names)];
      })
      .catch(() => [ROUND_ROBIN]);
  }

  /** GET a JSON path, from up to two servers within `timeoutMs`. Throws when none answers. */
  async function get(path: string, params: Record<string, string>, timeoutMs = TIMEOUT_MS): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    const hosts = shuffled(await servers(), random).slice(0, 2);
    let lastError: unknown = new Error("no server");
    for (const host of hosts) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const url = new URL(`https://${host}${path}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      try {
        const response = await fetchImpl(url.toString(), { headers, signal: AbortSignal.timeout(left) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  const playable = (data: unknown): Station[] => (Array.isArray(data) ? data.map(toStation).filter((s): s is Station => s !== null) : []);

  async function list(path: string, params: Record<string, string>, timeoutMs?: number): Promise<unknown[]> {
    return lists.remember(path, async () => {
      const data = await get(path, params, timeoutMs);
      return Array.isArray(data) ? data : [];
    });
  }

  return {
    async search(query, limit, timeoutMs) {
      const params: Record<string, string> = {
        hidebroken: "true",
        is_https: "true",
        ...(query.random ? { order: "random" } : { order: "clickcount", reverse: "true" }),
        // Asked for a few more: some entries fail our own checks.
        limit: String(Math.min(100, limit + 10))
      };
      const name = query.name?.trim();
      const country = query.country?.trim();
      const state = query.state?.trim();
      const tag = query.tag?.trim();
      if (name) params.name = name;
      if (country && /^[a-z]{2}$/i.test(country)) params.countrycode = country.toUpperCase();
      else if (country) params.country = country;
      if (state) params.state = state;
      if (tag) params.tag = tag.toLowerCase();
      const lookup = async () => playable(await get("/json/stations/search", params, timeoutMs)).slice(0, limit);
      // A random pick is a new pick each time; a search is the same for a while.
      const key = JSON.stringify([name?.toLowerCase(), country?.toLowerCase(), state?.toLowerCase(), tag?.toLowerCase(), limit]);
      try {
        return await (query.random ? lookup() : searches.remember(key, lookup));
      } catch (error) {
        console.warn(`[Stations] Search failed: ${(error as Error)?.message ?? error}`);
        return [];
      }
    },

    async byId(id, timeoutMs) {
      try {
        return playable(await get(`/json/stations/byuuid/${encodeURIComponent(id)}`, {}, timeoutMs))[0] ?? null;
      } catch (error) {
        console.warn(`[Stations] Lookup of ${id} failed: ${(error as Error)?.message ?? error}`);
        return null;
      }
    },

    async click(id) {
      try {
        await get(`/json/url/${encodeURIComponent(id)}`, {}, 5000);
      } catch {
        /* a missed click only affects the directory's ranking */
      }
    },

    async countries(typed, timeoutMs) {
      const text = typed.trim().toLowerCase();
      let all: CountryOption[];
      try {
        all = (await list("/json/countries", { hidebroken: "true", order: "stationcount", reverse: "true" }, timeoutMs))
          .map((c) => c as Record<string, unknown>)
          .map((c) => ({ name: String(c.name ?? "").trim(), code: String(c.iso_3166_1 ?? "").trim().toUpperCase(), stations: Number(c.stationcount) || 0 }))
          .filter((c) => c.name && c.code);
      } catch {
        return [];
      }
      if (!text) return all;
      const exact = all.filter((c) => c.code.toLowerCase() === text);
      return [...exact, ...all.filter((c) => !exact.includes(c) && c.name.toLowerCase().includes(text))];
    },

    async tags(typed, timeoutMs) {
      const text = typed.trim().toLowerCase();
      try {
        return (await list("/json/tags", { hidebroken: "true", order: "stationcount", reverse: "true", limit: "1000" }, timeoutMs))
          .map((t) => t as Record<string, unknown>)
          .map((t) => ({ name: String(t.name ?? "").trim(), stations: Number(t.stationcount) || 0 }))
          .filter((t) => t.name && t.name.length <= 100 && (!text || t.name.toLowerCase().includes(text)));
      } catch {
        return [];
      }
    },

    async states(typed, countryCode, timeoutMs) {
      const text = typed.trim().toLowerCase();
      const code = countryCode?.trim().toUpperCase();
      try {
        // Every state of every country in one list (a few thousand), kept for a day like the others.
        return (await list("/json/states", { hidebroken: "true", order: "stationcount", reverse: "true", limit: "100000" }, timeoutMs))
          .map((s) => s as Record<string, unknown>)
          .map((s) => ({ name: String(s.name ?? "").trim(), countryCode: String(s.countrycode ?? "").trim().toUpperCase(), stations: Number(s.stationcount) || 0 }))
          .filter((s) => s.name && s.name.length <= 100 && (!code || s.countryCode === code) && (!text || s.name.toLowerCase().includes(text)));
      } catch {
        return [];
      }
    }
  };
}

/** The bot's client (one cache for every command and the extractor). */
export const radioBrowser = createRadioBrowser();
