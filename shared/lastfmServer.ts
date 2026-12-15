/**
 * Server-only Last.fm API client: signatures, the session exchange (site)
 * and now-playing / scrobble calls (bot). Never import this from client
 * components. Plain HTTPS + an md5 signature, no SDK.
 *
 * Env (same values on bot and dashboard):
 *   LASTFM_API_KEY     API key of the Last.fm API account (last.fm/api/account/create)
 *   LASTFM_API_SECRET  its shared secret
 *   LINKED_ACCOUNTS_KEY  encrypts the stored session keys (shared/linkedAccountsServer.ts)
 * Without all three, Last.fm is off: /lastfm is hidden and nothing is sent.
 */
import { createHash } from "node:crypto";
import { linkedAccountsKeyConfigured } from "./linkedAccountsServer";

export const LASTFM_API_URL = "https://ws.audioscrobbler.com/2.0/";

/** Every call gives up after this long. */
export const LASTFM_TIMEOUT_MS = 8_000;

/** Last.fm takes at most 50 scrobbles per request. */
export const LASTFM_MAX_BATCH = 50;

export interface LastfmConfig {
  apiKey: string;
  secret: string;
}

/** The API account from env, or null when it is not configured. */
export function lastfmConfig(env: Record<string, string | undefined> = process.env): LastfmConfig | null {
  const apiKey = env.LASTFM_API_KEY?.trim();
  const secret = env.LASTFM_API_SECRET?.trim();
  return apiKey && secret ? { apiKey, secret } : null;
}

/** Whether Last.fm linking and scrobbling can run: API account + the key that encrypts session keys. */
export function lastfmAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return lastfmConfig(env) !== null && linkedAccountsKeyConfigured();
}

/**
 * Last.fm's api_sig: every parameter except `format` and `callback`, sorted
 * by name, concatenated as <name><value>, then the shared secret, md5 of the
 * UTF-8 bytes (last.fm/api/authspec, "Sign your calls").
 */
export function lastfmSignature(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params)
    .filter((name) => name !== "format" && name !== "callback")
    .sort()
    .map((name) => `${name}${params[name]}`)
    .join("");
  return createHash("md5").update(`${base}${secret}`, "utf8").digest("hex");
}

/**
 * A failed call. `code` is Last.fm's error number when it sent one
 * (last.fm/api/errorcodes); `status` the HTTP status, 0 for a network
 * failure or a timeout.
 */
export class LastfmError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: number) {
    super(message);
    this.name = "LastfmError";
  }

  /** Error 9: the session key was revoked (the user removed Bypass on last.fm). */
  get sessionInvalid(): boolean {
    return this.code === 9;
  }

  /**
   * Worth one more try later: Last.fm or the network had a moment (HTTP 5xx,
   * no answer, error 11 "service offline", 16 "temporarily unavailable", 29
   * "rate limit exceeded"). Anything else is a request Last.fm will keep
   * refusing.
   */
  get retryable(): boolean {
    if (this.sessionInvalid) return false;
    if (this.code === 11 || this.code === 16 || this.code === 29) return true;
    return this.status === 0 || this.status >= 500;
  }
}

type Fetch = typeof fetch;

/**
 * One signed API call. Writes (scrobble, now playing) are POSTs; reads are
 * GETs. Answers as JSON; a Last.fm error body throws LastfmError.
 */
export async function lastfmCall<T>(
  config: LastfmConfig,
  method: string,
  params: Record<string, string>,
  options: { post?: boolean; timeoutMs?: number; fetchImpl?: Fetch } = {}
): Promise<T> {
  const signed: Record<string, string> = { ...params, method, api_key: config.apiKey };
  signed.api_sig = lastfmSignature(signed, config.secret);
  signed.format = "json";
  const body = new URLSearchParams(signed);
  const doFetch = options.fetchImpl ?? fetch;
  const init: RequestInit = {
    signal: AbortSignal.timeout(options.timeoutMs ?? LASTFM_TIMEOUT_MS),
    headers: { "User-Agent": "BypassMusicBot/1.0 (+https://bypassmusicbot.com)" }
  };

  let res: Response;
  try {
    res = options.post
      ? await doFetch(LASTFM_API_URL, {
          ...init,
          method: "POST",
          headers: { ...(init.headers as Record<string, string>), "Content-Type": "application/x-www-form-urlencoded" },
          body
        })
      : await doFetch(`${LASTFM_API_URL}?${body.toString()}`, init);
  } catch (error) {
    throw new LastfmError(`Last.fm ${method}: ${(error as Error)?.name === "TimeoutError" ? "timed out" : "unreachable"}`, 0);
  }

  const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: unknown; message?: unknown }) | null;
  if (json && typeof json.error === "number") {
    const text = typeof json.message === "string" ? json.message : "error";
    throw new LastfmError(`Last.fm ${method}: ${json.error} ${text}`, res.status, json.error);
  }
  if (!res.ok || !json) throw new LastfmError(`Last.fm ${method}: HTTP ${res.status}`, res.status);
  return json as T;
}

/** Web auth token (from the callback) → the user's name and a session key that does not expire. */
export async function getSession(config: LastfmConfig, token: string, fetchImpl?: Fetch): Promise<{ name: string; key: string }> {
  const data = await lastfmCall<{ session?: { name?: string; key?: string } }>(config, "auth.getSession", { token }, { fetchImpl });
  const name = data.session?.name;
  const key = data.session?.key;
  if (!name || !key) throw new LastfmError("Last.fm auth.getSession: no session in the answer", 200);
  return { name, key };
}

/** A song as Last.fm takes it. */
export interface LastfmTrack {
  artist: string;
  track: string;
  album?: string;
  /** Length in seconds. */
  durationSec?: number;
}

export interface ScrobbleEntry extends LastfmTrack {
  /** When the song started, UNIX seconds (UTC). */
  timestamp: number;
  /** False for songs the listener didn't pick (autoplay, radio). */
  chosenByUser?: boolean;
}

function trackParams(t: LastfmTrack, suffix = ""): Record<string, string> {
  const out: Record<string, string> = { [`artist${suffix}`]: t.artist, [`track${suffix}`]: t.track };
  if (t.album) out[`album${suffix}`] = t.album;
  if (t.durationSec && t.durationSec > 0) out[`duration${suffix}`] = String(Math.round(t.durationSec));
  return out;
}

/** track.scrobble parameters for a batch: artist[i], track[i], timestamp[i], … */
export function scrobbleParams(entries: ScrobbleEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  entries.slice(0, LASTFM_MAX_BATCH).forEach((entry, i) => {
    Object.assign(out, trackParams(entry, `[${i}]`));
    out[`timestamp[${i}]`] = String(Math.floor(entry.timestamp));
    if (entry.chosenByUser === false) out[`chosenByUser[${i}]`] = "0";
  });
  return out;
}

export function updateNowPlaying(config: LastfmConfig, sessionKey: string, track: LastfmTrack, fetchImpl?: Fetch): Promise<unknown> {
  return lastfmCall(config, "track.updateNowPlaying", { ...trackParams(track), sk: sessionKey }, { post: true, fetchImpl });
}

/** Scrobble up to 50 songs in one request. Returns how many Last.fm accepted and ignored. */
export async function scrobble(
  config: LastfmConfig,
  sessionKey: string,
  entries: ScrobbleEntry[],
  fetchImpl?: Fetch
): Promise<{ accepted: number; ignored: number }> {
  const data = await lastfmCall<{ scrobbles?: { "@attr"?: { accepted?: number | string; ignored?: number | string } } }>(
    config,
    "track.scrobble",
    { ...scrobbleParams(entries), sk: sessionKey },
    { post: true, fetchImpl }
  );
  const attr = data.scrobbles?.["@attr"];
  return { accepted: Number(attr?.accepted ?? 0), ignored: Number(attr?.ignored ?? 0) };
}
