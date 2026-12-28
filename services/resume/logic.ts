import type { RadioSession } from "../radioLogic";
import { placementOf } from "../../utils/queueOrder";
import { hasOwnExtractor } from "../sourceQueries";

/**
 * Resuming sessions across a restart (deploys, crashes):
 * what to keep of a live queue, and whether and where to pick it up again.
 * Pure logic; services/resume/sessions.ts does the Discord and database work.
 */

/** A session older than this stays ended: whoever was listening has moved on. */
export const RESUME_MAX_AGE_MS = 10 * 60 * 1000;
/** Queued songs kept per session. */
export const RESUME_MAX_TRACKS = 500;
/** Start this far before the cut, so no part of the song is lost to it. */
export const RESUME_REWIND_MS = 3_000;
/** A session that was playing at this many crashes in a row is taken for their cause. */
export const RESUME_MAX_CRASHES = 3;
/** Crashes further apart than this are not in a row. */
export const CRASH_STREAK_MS = 10 * 60 * 1000;
/** A song with less than this left is not worth coming back to. */
export const RESUME_MIN_REMAINING_MS = 10_000;

const DEFAULT_VOLUME = 80;
/** discord-player's QueueRepeatMode.TRACK and QUEUE. */
const REPEAT_TRACK = 1;
const REPEAT_QUEUE = 2;

/** The parts of a queue track a snapshot keeps (structural, so tests pass plain objects). */
export interface TrackLike {
  title: string;
  author: string;
  url: string;
  thumbnail?: string | null;
  durationMS: number;
  source?: string;
  requestedBy?: { id: string } | null;
  /** Autoplay and AI radio picks carry flags here (services/autoplay.ts, services/radio.ts). */
  metadata?: unknown;
}

export interface SavedTrack {
  title: string;
  author: string;
  url: string;
  thumbnail: string;
  durationSec: number;
  requestedById: string | null;
  /** Picked by autoplay, not requested by someone. */
  autoplay: boolean;
  /** Picked by an AI radio batch. */
  aiRadio: boolean;
  /** Autoplay's pick that somebody chose since (services/autoplay.ts `markChosen`); absent otherwise. */
  chosen?: true;
  /** A Founder's priority song still waiting (utils/queueOrder); absent otherwise. */
  priority?: true;
  /** Asked to play next and still waiting; absent otherwise. */
  playNext?: true;
}

/** Where the player panel message is, so the next process takes it over. */
export interface PanelRef {
  channelId: string;
  messageId: string;
}

/** A live queue, read at shutdown. */
export interface SessionState {
  botId: string;
  guildId: string;
  now: Date;
  guessGame: boolean;
  voiceChannelId: string | null;
  textChannelId: string | null;
  panel: PanelRef | null;
  current: TrackLike | null;
  /** Where the song is, as the panel shows it. */
  positionMs: number;
  /**
   * Where its stream is, which is what a seek takes. The two differ under
   * effects that change the speed (nightcore, vaporwave).
   */
  streamMs: number;
  /** Someone paused it (not the player waiting for the channel or the connection). */
  paused: boolean;
  /** People (not bots) in the voice channel. */
  listeners: number;
  tracks: TrackLike[];
  volume: number;
  repeatMode: number;
  autoplay: boolean;
  autoplaySeen: string[];
  radio: RadioSession | null;
  audioBitrate: number;
  filters: string[];
  /** Crashes in a row it has already come back from. */
  crashes?: number;
}

export interface ResumeSnapshot {
  botId: string;
  guildId: string;
  savedAt: Date;
  voiceChannelId: string;
  textChannelId: string | null;
  panel: PanelRef | null;
  current: SavedTrack | null;
  positionMs: number;
  streamMs: number;
  /** Comes back paused. */
  paused: boolean;
  tracks: SavedTrack[];
  volume: number;
  repeatMode: number;
  autoplay: boolean;
  autoplaySeen: string[];
  radio: RadioSession | null;
  audioBitrate: number;
  filters: string[];
  /** Stored while it played (./checkpoints.ts), not at a shutdown: found at a start, the bot had crashed. */
  checkpoint?: boolean;
  /** Crashes in a row it had come back from by then. */
  crashes?: number;
}

const finite = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

/** Discord's links to uploaded files: signed, they stop working within a day. */
const DISCORD_FILE_HOST = /^(cdn\.discordapp\.com|media\.discordapp\.net)$/i;

function isUploadedFile(url: string): boolean {
  try {
    return DISCORD_FILE_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Whether a track can be found again after a restart: anything with a web
 * link or a search query. Uploaded files (expiring attachment links) and
 * generated speech (local paths) cannot.
 */
export function canResume(track: TrackLike): boolean {
  if (isUploadedFile(track.url || "")) return false;
  // A station, episode, site recording or direct link comes back by its query or link
  // (its own extractor looks the stream up again).
  if (hasOwnExtractor(track.url)) return true;
  if (track.source === "arbitrary") return false;
  return /^(https?:\/\/|ytsearch\d*:)/i.test(track.url || "");
}

function toSavedTrack(track: TrackLike): SavedTrack {
  const flags = (track.metadata ?? {}) as { autoplay?: boolean; aiRadio?: boolean; chosen?: boolean };
  const { priority, playNext } = placementOf(track);
  return {
    title: track.title || "Unknown",
    author: track.author || "",
    url: track.url,
    thumbnail: track.thumbnail || "",
    durationSec: Math.max(0, Math.round(finite(track.durationMS, 0) / 1000)),
    requestedById: track.requestedBy?.id ?? null,
    autoplay: Boolean(flags.autoplay),
    aiRadio: Boolean(flags.aiRadio),
    ...(flags.chosen ? { chosen: true as const } : {}),
    ...(priority ? { priority: true as const } : {}),
    ...(playNext ? { playNext: true as const } : {})
  };
}

/** What to keep of a live session, or null when there is nothing to come back to. */
export function buildSnapshot(state: SessionState): ResumeSnapshot | null {
  // A guess game's rounds and scores live in memory: it cannot be picked up.
  if (state.guessGame || !state.voiceChannelId) return null;
  const current = state.current && canResume(state.current) ? toSavedTrack(state.current) : null;
  const tracks = state.tracks.filter(canResume).slice(0, RESUME_MAX_TRACKS).map(toSavedTrack);
  if (!current && tracks.length === 0) return null;

  return {
    botId: state.botId,
    guildId: state.guildId,
    savedAt: state.now,
    voiceChannelId: state.voiceChannelId,
    textChannelId: state.textChannelId,
    panel: state.panel,
    current,
    positionMs: current ? Math.max(0, Math.round(finite(state.positionMs, 0))) : 0,
    streamMs: current ? Math.max(0, Math.round(finite(state.streamMs, 0))) : 0,
    // A pause with nobody in the room ends when people come back (the player's
    // pause-on-empty), so only one made for the people listening is kept.
    paused: state.paused && state.listeners > 0,
    tracks,
    volume: finite(state.volume, DEFAULT_VOLUME),
    repeatMode: finite(state.repeatMode, 0),
    autoplay: state.autoplay,
    autoplaySeen: state.autoplaySeen,
    radio: state.radio,
    audioBitrate: finite(state.audioBitrate, 128),
    filters: state.filters,
    crashes: state.crashes ?? 0
  };
}

export interface ResumePlan {
  /** The song to start with. */
  first: SavedTrack;
  /** Where to seek its stream, in ms. */
  seekMs: number;
  /** The same point in the song, in ms: what had already played before the restart. */
  fromMs: number;
  /** The queue behind it. */
  rest: SavedTrack[];
  /** `first` is the song the restart cut (already counted as played), not a new one. */
  continues: boolean;
}

/** Where a saved session picks up, or null when nothing is left of it. */
export function resumePlan(snapshot: ResumeSnapshot): ResumePlan | null {
  const { current, tracks } = snapshot;
  if (current) {
    const durationMs = current.durationSec * 1000;
    // No duration = a live stream (or a pick whose length was never known): seeking
    // into one would wait for audio that isn't there, so it starts from now.
    if (durationMs <= 0) return { first: current, seekMs: 0, fromMs: 0, rest: tracks, continues: true };
    // A paused song stays where it was held, however little is left of it.
    if (snapshot.paused || durationMs - snapshot.positionMs >= RESUME_MIN_REMAINING_MS) {
      return {
        first: current,
        seekMs: Math.max(0, snapshot.streamMs - RESUME_REWIND_MS),
        fromMs: Math.max(0, snapshot.positionMs - RESUME_REWIND_MS),
        rest: tracks,
        continues: true
      };
    }
    // It was ending. A looping song starts over, as it was about to.
    if (snapshot.repeatMode === REPEAT_TRACK) return { first: current, seekMs: 0, fromMs: 0, rest: tracks, continues: false };
    // A looping queue plays it again after the others.
    if (snapshot.repeatMode === REPEAT_QUEUE) return fromTheTop([...tracks, current]);
  }
  return tracks.length ? fromTheTop(tracks) : null;
}

function fromTheTop(tracks: SavedTrack[]): ResumePlan {
  return { first: tracks[0], seekMs: 0, fromMs: 0, rest: tracks.slice(1), continues: false };
}

export type ResumeSkip = "expired" | "nothingToPlay" | "noVoiceChannel" | "cannotJoin" | "nobodyListening" | "busy" | "keepsCrashing";

export interface ResumeContext {
  now: Date;
  /** The saved voice channel today. */
  voice: "ok" | "missing" | "unjoinable";
  /** People (not bots) in it. */
  listeners: number;
  /** Someone already started a new session in this server. */
  busy: boolean;
}

/** Crashes in a row this session was playing at, the one that left it included. */
export const crashesOf = (snapshot: ResumeSnapshot): number => (snapshot.checkpoint ? (snapshot.crashes ?? 0) + 1 : 0);

/** Why a saved session should stay ended, or null to resume it. */
export function skipReason(snapshot: ResumeSnapshot, context: ResumeContext): ResumeSkip | null {
  if (context.now.getTime() - snapshot.savedAt.getTime() > RESUME_MAX_AGE_MS) return "expired";
  if (!resumePlan(snapshot)) return "nothingToPlay";
  if (crashesOf(snapshot) >= RESUME_MAX_CRASHES) return "keepsCrashing";
  if (context.voice === "missing") return "noVoiceChannel";
  if (context.voice === "unjoinable") return "cannotJoin";
  if (context.busy) return "busy";
  // Nobody stayed: don't play to an empty room (24/7 servers get their idle rejoin from services/stay247.ts).
  if (context.listeners < 1) return "nobodyListening";
  return null;
}
