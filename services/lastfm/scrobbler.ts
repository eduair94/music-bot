import { LASTFM_MAX_BATCH, type LastfmTrack, type ScrobbleEntry } from "../../shared/lastfmServer";
import { isLiveSong, type PlayedSong, scrobbleSong, shouldScrobble, creditedListeners } from "./logic";

/**
 * Turns what plays in one voice channel into scrobbling calls for the linked
 * people listening there. One instance per service (Last.fm, ListenBrainz):
 * the deps say how to reach it, the rules are the same. One open song per key (a server); the player
 * wiring (services/lastfm/index.ts) feeds it song starts and ends.
 *
 * - Now playing: sent to linked listeners when the song starts (not for live streams).
 * - Scrobble: when the song ends (finished, skipped, stopped), for each linked
 *   person who was listening at its start and still is, if enough of it
 *   played (logic.shouldScrobble). Each person's scrobbles wait `flushDelayMs`
 *   and go out together, up to 50 per request.
 * - Failures: service or network trouble (5xx, timeout) is retried once after
 *   `retryDelayMs`; anything the service refuses (4xx) is dropped and reported;
 *   a revoked session key (Last.fm error 9, ListenBrainz 401) marks the link
 *   broken instead. Errors say which through `retryable` / `sessionInvalid`
 *   (LastfmError, ListenBrainzError).
 *
 * Never throws: it runs inside player events.
 */

export interface ScrobblerDeps {
  /** Session keys of the given Discord users who have this service linked and scrobbling on. */
  sessions(userIds: string[]): Promise<Map<string, string>>;
  nowPlaying(sessionKey: string, track: LastfmTrack): Promise<unknown>;
  scrobble(sessionKey: string, entries: ScrobbleEntry[]): Promise<{ accepted: number; ignored: number }>;
  /** The service refused this session key of the user's; it may have been replaced since. */
  onSessionInvalid(userId: string, sessionKey: string): Promise<void>;
  /** A failure worth an error event: `what` = "sessions" | "nowPlaying" | "scrobble". */
  onError(error: unknown, what: string): void;
  now(): number;
  flushDelayMs: number;
  retryDelayMs: number;
  /** Most entries per scrobble call (default: Last.fm's 50). */
  maxBatch?: number;
}

/** What a failed call tells the scrobbler (LastfmError, ListenBrainzError). */
interface ScrobbleFailure {
  retryable: boolean;
  sessionInvalid: boolean;
}

function failure(error: unknown): ScrobbleFailure | null {
  if (!(error instanceof Error)) return null;
  const e = error as Error & Partial<ScrobbleFailure>;
  return typeof e.retryable === "boolean" && typeof e.sessionInvalid === "boolean" ? { retryable: e.retryable, sessionInvalid: e.sessionInvalid } : null;
}

export interface TrackStart {
  song: PlayedSong;
  /** People in the channel who can hear it (not bots, not deafened). */
  listeners: ReadonlySet<string>;
  /** Someone who gets neither now playing nor the scrobble (the member /follow plays along with: Spotify scrobbles for them). */
  exclude?: string;
  /** False for songs nobody in the channel picked (autoplay, radio). */
  chosenByUser?: boolean;
  /** The song is coming back after a restart, this far in. */
  alreadyPlayedMs?: number;
  /** The player's track id, so a late end of another song can't close this one. */
  trackId?: string;
}

export interface TrackEnd {
  /** How long it played since it (re)started, without pauses. */
  playedMs: number;
  /** Who is still listening; null when that can't be known (the bot was pulled out of voice): those at the start count. */
  listeners: ReadonlySet<string> | null;
  /** The player's track id of the song that ended. */
  trackId?: string;
}

interface OpenSong {
  trackId?: string;
  track: LastfmTrack | null;
  live: boolean;
  durationMs: number;
  startedAtMs: number;
  alreadyPlayedMs: number;
  listeners: Set<string>;
  chosenByUser: boolean;
}

interface Pending {
  sessionKey: string;
  entries: ScrobbleEntry[];
  /** 0 = first try, 1 = the retry. */
  attempt: number;
  timer: NodeJS.Timeout | null;
}

export class Scrobbler {
  private readonly open = new Map<string, OpenSong>();
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly deps: ScrobblerDeps) {}

  public async trackStarted(key: string, start: TrackStart): Promise<void> {
    const already = Math.max(0, start.alreadyPlayedMs ?? 0);
    const listeners = new Set([...start.listeners].filter((id) => id !== start.exclude));
    const song: OpenSong = {
      trackId: start.trackId,
      track: scrobbleSong(start.song),
      live: isLiveSong(start.song),
      durationMs: start.song.durationMs,
      startedAtMs: this.deps.now() - already,
      alreadyPlayedMs: already,
      listeners,
      chosenByUser: start.chosenByUser !== false
    };
    this.open.set(key, song);
    if (!song.track || song.live || listeners.size === 0) return;

    const sessions = await this.lookup([...listeners]);
    const track = song.track;
    await Promise.all(
      [...sessions].map(([userId, sessionKey]) =>
        this.deps.nowPlaying(sessionKey, track).catch((error) => this.failed(userId, sessionKey, error, "nowPlaying"))
      )
    );
  }

  public async trackEnded(key: string, end: TrackEnd): Promise<void> {
    const song = this.open.get(key);
    if (!song) return;
    if (song.trackId && end.trackId && song.trackId !== end.trackId) return;
    this.open.delete(key);
    if (!song.track) return;
    const played = song.alreadyPlayedMs + Math.max(0, end.playedMs);
    if (!shouldScrobble({ durationMs: song.durationMs, playedMs: played, live: song.live })) return;
    const credited = end.listeners ? creditedListeners(song.listeners, end.listeners) : song.listeners;
    if (credited.size === 0) return;

    const sessions = await this.lookup([...credited]);
    const entry: ScrobbleEntry = { ...song.track, timestamp: Math.floor(song.startedAtMs / 1000) };
    if (!song.chosenByUser) entry.chosenByUser = false;
    for (const [userId, sessionKey] of sessions) this.queue(userId, sessionKey, entry);
  }

  /** Forget a server's open song without scrobbling it (the bot left before it ended). */
  public drop(key: string): void {
    this.open.delete(key);
  }

  private async lookup(userIds: string[]): Promise<Map<string, string>> {
    try {
      return await this.deps.sessions(userIds);
    } catch (error) {
      this.deps.onError(error, "sessions");
      return new Map();
    }
  }

  private queue(userId: string, sessionKey: string, entry: ScrobbleEntry): void {
    const waiting = this.pending.get(userId);
    if (waiting) {
      waiting.entries.push(entry);
      waiting.sessionKey = sessionKey;
      return;
    }
    const pending: Pending = { sessionKey, entries: [entry], attempt: 0, timer: null };
    this.pending.set(userId, pending);
    this.schedule(userId, pending, this.deps.flushDelayMs);
  }

  private schedule(userId: string, pending: Pending, delayMs: number): void {
    pending.timer = setTimeout(() => void this.flush(userId), delayMs);
    pending.timer.unref?.();
  }

  private async flush(userId: string): Promise<void> {
    const pending = this.pending.get(userId);
    if (!pending) return;
    this.pending.delete(userId);
    const max = this.deps.maxBatch ?? LASTFM_MAX_BATCH;
    const batch = pending.entries.slice(0, max);
    const rest = pending.entries.slice(max);
    for (const entry of rest) this.queue(userId, pending.sessionKey, entry);

    try {
      await this.deps.scrobble(pending.sessionKey, batch);
    } catch (error) {
      if (failure(error)?.retryable && pending.attempt === 0) {
        const retry: Pending = { sessionKey: pending.sessionKey, entries: batch, attempt: 1, timer: null };
        // Songs that ended meanwhile join the retry.
        const later = this.pending.get(userId);
        if (later) {
          if (later.timer) clearTimeout(later.timer);
          retry.entries.push(...later.entries);
        }
        this.pending.set(userId, retry);
        this.schedule(userId, retry, this.deps.retryDelayMs);
        return;
      }
      await this.failed(userId, pending.sessionKey, error, "scrobble");
    }
  }

  private async failed(userId: string, sessionKey: string, error: unknown, what: string): Promise<void> {
    const known = failure(error);
    if (known?.sessionInvalid) {
      await this.deps.onSessionInvalid(userId, sessionKey).catch((e) => this.deps.onError(e, "sessions"));
      return;
    }
    // A missed "now playing" is gone in a few minutes anyway: only a refusal is worth reporting.
    if (what === "nowPlaying" && known?.retryable) return;
    this.deps.onError(error, what);
  }
}
