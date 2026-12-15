import type { LastfmTrack } from "../../shared/lastfmServer";
import { songFromVideoTitle } from "../songMatch";

/**
 * Pure Last.fm rules: what a played song is called on Last.fm, and when a
 * song counts as listened to (last.fm/api/scrobbling).
 */

/** Words a bracket may hold and still be upload noise ("(Official Music Video)", "[HD]"). */
const NOISE_WORDS = new Set([
  "official", "music", "video", "audio", "lyric", "lyrics", "visualizer", "visualiser", "hd", "hq", "4k",
  "clip", "videoclip", "oficial", "officiel", "remastered", "mv", "m/v", "full", "new"
]);
/** At least one of these makes a bracket noise ("(Official)" alone is left alone). */
const NOISE_CORE = new Set(["video", "audio", "lyric", "lyrics", "visualizer", "visualiser", "hd", "hq", "4k", "clip", "videoclip", "mv", "m/v"]);

function isNoise(inside: string): boolean {
  const words = inside.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => NOISE_WORDS.has(w)) && words.some((w) => NOISE_CORE.has(w));
}

/**
 * A video title as a song title: "(Official Video)", "[Lyrics]", "| Artist",
 * "- Official Audio", a trailing "4K" and wrapping quotes go; what names a
 * different recording or a guest ("(Live at …)", "(feat. …)", "- 2012
 * Remaster") stays.
 */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[|｜].*$/, "")
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (whole, inside: string) => (isNoise(inside) ? "" : whole))
    .replace(/\s+[-–—]\s+(official\s+)?(music\s+)?(video|audio|lyrics?(\s+video)?|visuali[sz]er)\s*$/i, "")
    .replace(/\s+\b(4k|hd|hq)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”'](.+)["“”']$/, "$1")
    .trim();
}

/** What the player knows about a song (a discord-player Track's fields). */
export interface PlayedSong {
  title: string;
  author: string;
  durationMs: number;
  /** Track.raw: a song from Spotify & co. carries its real title, artist(s) and album there. */
  raw?: unknown;
}

interface KnownSong {
  title?: unknown;
  artist?: unknown;
  artists?: unknown;
  album?: unknown;
  durationSec?: unknown;
  live?: unknown;
  isLive?: unknown;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * The song as Last.fm should get it, or null when there is no artist or
 * title to send. A song from Spotify, Apple Music or Deezer (bridged, or
 * followed) is sent as that service names it; a YouTube upload is read from
 * its title and channel (songMatch's reading) and cleaned.
 */
export function scrobbleSong(song: PlayedSong): LastfmTrack | null {
  const raw = (song.raw ?? {}) as KnownSong;
  const knownTitle = text(raw.title);
  const knownArtist = Array.isArray(raw.artists) ? text(raw.artists[0]) : text(raw.artist);
  const durationSec = typeof raw.durationSec === "number" && raw.durationSec > 0 ? raw.durationSec : Math.round(song.durationMs / 1000);

  let artist: string;
  let track: string;
  if (knownTitle && knownArtist) {
    artist = knownArtist;
    track = knownTitle;
  } else {
    const read = songFromVideoTitle(cleanTitle(song.title), song.author ?? "", null);
    artist = read.artist.trim();
    track = cleanTitle(read.title);
  }
  if (!artist || !track) return null;

  const out: LastfmTrack = { artist, track };
  const album = text(raw.album);
  if (album) out.album = album;
  if (durationSec > 0) out.durationSec = durationSec;
  return out;
}

/** A live stream (internet radio, a YouTube live): no length, or flagged live. Never scrobbled. */
export function isLiveSong(song: { durationMs: number; raw?: unknown }): boolean {
  const raw = (song.raw ?? {}) as KnownSong;
  return !(song.durationMs > 0) || raw.live === true || raw.isLive === true;
}

/** Songs shorter than this never scrobble. */
export const MIN_SCROBBLE_SONG_MS = 30_000;

/** How much of a song must play before it scrobbles: half of it, or 4 minutes, whichever is first. */
export function scrobbleThresholdMs(durationMs: number): number {
  return Math.min(durationMs / 2, 4 * 60_000);
}

export function shouldScrobble(p: { durationMs: number; playedMs: number; live: boolean }): boolean {
  if (p.live || p.durationMs < MIN_SCROBBLE_SONG_MS) return false;
  return p.playedMs >= scrobbleThresholdMs(p.durationMs);
}

/** Who gets a scrobble: in the channel (and not deafened) when the song started and still when it ended. */
export function creditedListeners(atStart: ReadonlySet<string>, atEnd: ReadonlySet<string>): Set<string> {
  return new Set([...atStart].filter((id) => atEnd.has(id)));
}
