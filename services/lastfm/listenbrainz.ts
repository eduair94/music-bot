import type { LastfmTrack, ScrobbleEntry } from "../../shared/lastfmServer";

/**
 * ListenBrainz client (listenbrainz.org, free and open, run by MetaBrainz):
 * a second place Bypass scrobbles to, beside Last.fm. A user pastes their
 * user token (listenbrainz.org/settings) into /lastfm listenbrainz link; it
 * is checked with validate-token and stored encrypted (listenbrainzStore.ts).
 * Plain HTTPS + JSON, no SDK. Docs: listenbrainz.readthedocs.io (API).
 */

/** `provider` of a ListenBrainz document in `linkedaccounts`. */
export const LISTENBRAINZ_PROVIDER = "listenbrainz" as const;

export const LISTENBRAINZ_API_URL = "https://api.listenbrainz.org/1/";

/** Where a user finds (and can reset) their user token. */
export const LISTENBRAINZ_TOKEN_URL = "https://listenbrainz.org/settings/";

export const LISTENBRAINZ_TIMEOUT_MS = 8_000;

/** Listens per submit-listens request; the API takes more, this keeps one request small. */
export const LISTENBRAINZ_MAX_BATCH = 50;

/** ListenBrainz user tokens are UUIDs. Anything else is a paste mistake, refused before any call. */
const TOKEN_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function looksLikeToken(value: string): boolean {
  return TOKEN_SHAPE.test(value.trim());
}

/** A failed call: `status` is the HTTP status, 0 for a network failure or a timeout. */
export class ListenBrainzError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ListenBrainzError";
  }

  /** 401: the token was reset or is wrong; the user must link again. */
  get sessionInvalid(): boolean {
    return this.status === 401;
  }

  /** Worth one more try later: no answer, rate limited (429) or a server error. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

type Fetch = typeof fetch;

async function call<T>(path: string, token: string, body: unknown | undefined, fetchImpl: Fetch = fetch): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Token ${token}`,
    "User-Agent": "BypassMusicBot/1.0 (+https://bypassmusicbot.com)"
  };
  let res: Response;
  try {
    res = await fetchImpl(`${LISTENBRAINZ_API_URL}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(LISTENBRAINZ_TIMEOUT_MS)
    });
  } catch (error) {
    throw new ListenBrainzError(`ListenBrainz ${path}: ${(error as Error)?.name === "TimeoutError" ? "timed out" : "unreachable"}`, 0);
  }
  const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: unknown }) | null;
  if (!res.ok) {
    // The error text never carries the token (it only travels in the header).
    const text = typeof json?.error === "string" ? `: ${json.error.slice(0, 200)}` : "";
    throw new ListenBrainzError(`ListenBrainz ${path}: HTTP ${res.status}${text}`, res.status);
  }
  return (json ?? {}) as T;
}

/** The token's user name, or null when ListenBrainz says the token is not valid. */
export async function validateToken(token: string, fetchImpl?: Fetch): Promise<string | null> {
  try {
    const data = await call<{ valid?: boolean; user_name?: string }>("validate-token", token, undefined, fetchImpl);
    return data.valid && data.user_name ? data.user_name : null;
  } catch (error) {
    if (error instanceof ListenBrainzError && (error.status === 400 || error.status === 401)) return null;
    throw error;
  }
}

interface TrackMetadata {
  artist_name: string;
  track_name: string;
  release_name?: string;
  additional_info: Record<string, string | number>;
}

/** A song as ListenBrainz takes it (track_metadata of a listen). */
export function trackMetadata(track: LastfmTrack): TrackMetadata {
  const info: Record<string, string | number> = { submission_client: "Bypass", media_player: "Discord" };
  if (track.durationSec && track.durationSec > 0) info.duration_ms = Math.round(track.durationSec * 1000);
  const out: TrackMetadata = { artist_name: track.artist, track_name: track.track, additional_info: info };
  if (track.album) out.release_name = track.album;
  return out;
}

/** submit-listens body: one listen is "single", several an "import" (the API's own rule). */
export function listensBody(entries: ScrobbleEntry[]): { listen_type: "single" | "import"; payload: { listened_at: number; track_metadata: TrackMetadata }[] } {
  const payload = entries
    .slice(0, LISTENBRAINZ_MAX_BATCH)
    .map((entry) => ({ listened_at: Math.floor(entry.timestamp), track_metadata: trackMetadata(entry) }));
  return { listen_type: payload.length === 1 ? "single" : "import", payload };
}

export function playingNow(token: string, track: LastfmTrack, fetchImpl?: Fetch): Promise<unknown> {
  return call("submit-listens", token, { listen_type: "playing_now", payload: [{ track_metadata: trackMetadata(track) }] }, fetchImpl);
}

/** Submit up to LISTENBRAINZ_MAX_BATCH listens. ListenBrainz answers "ok" for the whole batch or refuses it. */
export async function submitListens(token: string, entries: ScrobbleEntry[], fetchImpl?: Fetch): Promise<{ accepted: number; ignored: number }> {
  const body = listensBody(entries);
  if (body.payload.length === 0) return { accepted: 0, ignored: 0 };
  await call("submit-listens", token, body, fetchImpl);
  return { accepted: body.payload.length, ignored: 0 };
}
