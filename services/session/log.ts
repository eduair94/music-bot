/**
 * What a server's music session played, in this process: the songs that
 * started (for "Save as server playlist") and the longest any of them was
 * listened to (the 👍/👎 ask needs one real listen). Fed by the player's
 * track events (services/discordPlayer.ts); taken, and so cleared, by the
 * player panel when the session ends (services/playerPanel.ts `end`).
 *
 * A guess-the-song game never reaches it: its previews report no starts.
 */

/** The most songs one session keeps (the latest ones); a 24/7 autoplay session never ends. */
export const SESSION_MAX_TRACKS = 200;

export interface SessionTrack {
  title: string;
  author: string;
  url: string;
  /** Seconds, 0 for a live stream. */
  duration: number;
  thumbnail?: string;
}

export interface SessionSummary {
  /** Songs that started, in order, each once (a looped or replayed song is not saved twice). */
  tracks: SessionTrack[];
  /** The longest any song played, in ms. */
  longestMs: number;
  /** The song the session ended on (the last one that started). */
  last: SessionTrack | null;
}

interface Live {
  tracks: SessionTrack[];
  seen: Set<string>;
  longestMs: number;
  last: SessionTrack | null;
  /** The song that started and has not reported its end, with when it started. */
  open: { startedAt: number; durationMs: number } | null;
}

const sessions = new Map<string, Live>();

/** What the log needs of a discord-player Track. */
export interface StartedTrack {
  title: string;
  author: string;
  url: string;
  durationMS: number;
  thumbnail?: string;
}

/** playerStart: a song started in this server's session. */
export function noteSessionStart(guildId: string, track: StartedTrack, now = Date.now()): void {
  let live = sessions.get(guildId);
  if (!live) {
    live = { tracks: [], seen: new Set(), longestMs: 0, last: null, open: null };
    sessions.set(guildId, live);
  }
  closeOpen(live, now);
  const entry: SessionTrack = {
    title: track.title,
    author: track.author,
    url: track.url,
    duration: Math.max(0, Math.round((track.durationMS || 0) / 1000)),
    ...(track.thumbnail ? { thumbnail: track.thumbnail } : {})
  };
  live.last = entry;
  live.open = { startedAt: now, durationMs: Math.max(0, track.durationMS || 0) };
  const key = track.url || `${track.title}\u0000${track.author}`;
  if (live.seen.has(key)) return;
  live.seen.add(key);
  live.tracks.push(entry);
  if (live.tracks.length > SESSION_MAX_TRACKS) live.tracks.shift();
}

/**
 * A song of the session ended (finished, skipped, stopped, failed) after
 * playing `playedMs`. Ignored when the session was already taken: a 24/7
 * stop asks for the summary before the song's stop is recorded.
 */
export function noteSessionListen(guildId: string, playedMs: number): void {
  const live = sessions.get(guildId);
  if (!live) return;
  live.open = null;
  if (Number.isFinite(playedMs) && playedMs > live.longestMs) live.longestMs = playedMs;
}

/** The open song counts for the time since it started (capped at its length; pauses are not taken out). */
function closeOpen(live: Live, now: number): void {
  if (!live.open) return;
  const elapsed = Math.max(0, now - live.open.startedAt);
  const played = live.open.durationMs > 0 ? Math.min(elapsed, live.open.durationMs) : elapsed;
  if (played > live.longestMs) live.longestMs = played;
  live.open = null;
}

/** The session is over: its summary (null when nothing played), and the next song starts a new one. */
export function takeSession(guildId: string, now = Date.now()): SessionSummary | null {
  const live = sessions.get(guildId);
  if (!live) return null;
  sessions.delete(guildId);
  closeOpen(live, now);
  if (!live.tracks.length) return null;
  return { tracks: live.tracks, longestMs: live.longestMs, last: live.last };
}
