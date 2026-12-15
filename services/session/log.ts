/**
 * What a server's music session played, in this process: the songs that
 * started (for "Save as server playlist", the share nudge and the tips) and
 * the longest any of them was listened to (the 👍/👎 ask needs one real
 * listen). Fed by the player's track events (services/discordPlayer.ts);
 * taken, and so cleared, by the player panel when the session ends
 * (services/playerPanel.ts `end`). The one count of songs per session.
 *
 * Listening time is only what the player measured (pauses taken out): a
 * song whose end was never reported counts nothing.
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
  /** Keys of the songs in `tracks` (trimmed with it). */
  seen: Set<string>;
  /** Songs that started, repeats included. */
  started: number;
  longestMs: number;
  last: SessionTrack | null;
  /** The song that started and has not reported its end: its length, to cap what it is credited. */
  open: { durationMs: number } | null;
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

const songKey = (track: { url: string; title: string; author: string }) => track.url || `${track.title}\u0000${track.author}`;

/** playerStart: a song started in this server's session. */
export function noteSessionStart(guildId: string, track: StartedTrack): void {
  let live = sessions.get(guildId);
  if (!live) {
    live = { tracks: [], seen: new Set(), started: 0, longestMs: 0, last: null, open: null };
    sessions.set(guildId, live);
  }
  live.started += 1;
  const entry: SessionTrack = {
    title: track.title,
    author: track.author,
    url: track.url,
    duration: Math.max(0, Math.round((track.durationMS || 0) / 1000)),
    ...(track.thumbnail ? { thumbnail: track.thumbnail } : {})
  };
  live.last = entry;
  live.open = { durationMs: Math.max(0, track.durationMS || 0) };
  const key = songKey(entry);
  if (live.seen.has(key)) return;
  live.seen.add(key);
  live.tracks.push(entry);
  if (live.tracks.length > SESSION_MAX_TRACKS) live.seen.delete(songKey(live.tracks.shift()!));
}

/** Songs started so far in this server's session, repeats included (0 when none is going). */
export function sessionSongCount(guildId: string): number {
  return sessions.get(guildId)?.started ?? 0;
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

/**
 * The session is over: its summary (null when nothing played), and the next
 * song starts a new one. `openPlayedMs`: how long the song still playing
 * has played, as the player measured it (pauses out); capped at its length.
 */
export function takeSession(guildId: string, openPlayedMs?: number): SessionSummary | null {
  const live = sessions.get(guildId);
  if (!live) return null;
  sessions.delete(guildId);
  if (live.open && openPlayedMs !== undefined && Number.isFinite(openPlayedMs)) {
    const { durationMs } = live.open;
    const played = Math.max(0, durationMs > 0 ? Math.min(openPlayedMs, durationMs) : openPlayedMs);
    if (played > live.longestMs) live.longestMs = played;
  }
  if (!live.tracks.length) return null;
  return { tracks: live.tracks, longestMs: live.longestMs, last: live.last };
}
