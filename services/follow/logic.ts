import { isBusyElsewhere, type RouteCandidate } from "../../shared/fleet";

/**
 * Listen along (/follow): the rules, without Discord or the player. The bot
 * reads one member's Spotify activity (Discord presence) and plays the same
 * song in their voice channel. services/follow/service.ts drives it.
 */

/** Spotify paused or closed for this long ends the follow. */
export const FOLLOW_IDLE_MS = 2 * 60_000;
/** Closer to the start than this, the song just plays from the top. */
export const SEEK_MIN_MS = 15_000;
/** Never seek into the last seconds of a song. */
export const SEEK_TAIL_MS = 20_000;
/** Bot and Spotify further apart than this: the member seeked, follow them. */
export const DRIFT_MS = 10_000;

/** Discord's ActivityType.Listening. */
const LISTENING = 2;

/** The parts of a discord.js Activity this reads. */
export interface ActivityLike {
  type: number;
  name: string;
  syncId?: string | null;
  details?: string | null;
  state?: string | null;
  assets?: { largeText?: string | null; largeImage?: string | null } | null;
  timestamps?: { start?: Date | null; end?: Date | null } | null;
}

/** What the member is playing on Spotify. */
export interface SpotifyNow {
  /** Spotify track id (the activity's sync id). */
  trackId: string;
  title: string;
  artists: string[];
  album: string | null;
  cover: string | null;
  /** Epoch ms the song started (moves when the member seeks). */
  startedAt: number | null;
  durationMs: number | null;
}

/** The song as the player queues it (a BridgedSong plus what Last.fm reads). */
export interface FollowSong {
  title: string;
  artist: string;
  artists: string[];
  album: string | null;
  durationSec: number | null;
  thumbnail: string | null;
}

const COVER_ID = /^[A-Za-z0-9]{10,64}$/;

/** Discord shows Spotify covers as "spotify:<image id>". */
export function spotifyCover(largeImage: string | null | undefined): string | null {
  if (!largeImage?.startsWith("spotify:")) return null;
  const id = largeImage.slice("spotify:".length);
  return COVER_ID.test(id) ? `https://i.scdn.co/image/${id}` : null;
}

const clean = (value: string | null | undefined) => (value ?? "").trim();
const epoch = (value: Date | null | undefined) => (value instanceof Date && !Number.isNaN(value.getTime()) ? value.getTime() : null);

/** The Spotify song in a member's activities, or null. */
export function spotifyNow(activities: readonly ActivityLike[]): SpotifyNow | null {
  const activity = activities.find((a) => a.type === LISTENING && a.name === "Spotify" && a.syncId);
  const title = clean(activity?.details);
  if (!activity?.syncId || !title) return null;
  const artists = clean(activity.state)
    .split(";")
    .map((a) => a.trim())
    .filter(Boolean);
  const startedAt = epoch(activity.timestamps?.start);
  const endsAt = epoch(activity.timestamps?.end);
  return {
    trackId: activity.syncId,
    title,
    artists,
    album: clean(activity.assets?.largeText) || null,
    cover: spotifyCover(activity.assets?.largeImage),
    startedAt,
    durationMs: startedAt !== null && endsAt !== null && endsAt > startedAt ? endsAt - startedAt : null
  };
}

export function followSong(now: SpotifyNow): FollowSong {
  return {
    title: now.title,
    artist: now.artists.join(", "),
    artists: now.artists,
    album: now.album,
    durationSec: now.durationMs ? Math.round(now.durationMs / 1000) : null,
    thumbnail: now.cover
  };
}

/** Where the member is in the song, or null without timestamps. */
function memberPositionMs(now: SpotifyNow, at: number): number | null {
  if (now.startedAt === null || now.durationMs === null) return null;
  return Math.min(Math.max(0, at - now.startedAt), now.durationMs);
}

/** Where to seek a song that just started on the bot so it matches the member; null = play from the top. */
export function seekTargetMs(now: SpotifyNow, at: number): number | null {
  const position = memberPositionMs(now, at);
  if (position === null || now.durationMs === null) return null;
  return position >= SEEK_MIN_MS && now.durationMs - position >= SEEK_TAIL_MS ? position : null;
}

/** Where to seek when the bot has drifted from the member (they seeked in Spotify); null = close enough. */
export function driftSeekMs(now: SpotifyNow, at: number, botPositionMs: number): number | null {
  const position = memberPositionMs(now, at);
  if (position === null || now.durationMs === null) return null;
  if (Math.abs(position - botPositionMs) <= DRIFT_MS) return null;
  if (position < SEEK_MIN_MS) return 0;
  return now.durationMs - position >= SEEK_TAIL_MS ? position : null;
}

/**
 * Which presences an instance with the Presence Intent keeps in memory: the
 * followed member's, and those of members listening on Spotify, so /follow
 * can start at once (Discord sends a presence when it changes, not when the
 * member joins voice). Everything else is dropped on arrival.
 */
export function keepPresence(who: { followed: boolean; listeningOnSpotify: boolean }): boolean {
  return who.followed || who.listeningOnSpotify;
}

export type FollowCandidate = RouteCandidate;

export type FollowRoute =
  | { kind: "instance"; instance: number }
  /** A bot that can't read presence is in the member's channel: two bots there would fight. */
  | { kind: "blocked"; instance: number }
  | { kind: "none" };

/**
 * Which instance plays along with a member (the primary's /follow):
 * 1. an instance with presence already in their channel;
 * 2. blocked when another instance is in that channel;
 * 3. else a free instance with presence (not in voice first), lowest number.
 */
export function pickFollowInstance(input: {
  voiceChannelId: string;
  candidates: FollowCandidate[];
  presence: number[];
  premiumActive: boolean;
}): FollowRoute {
  const { voiceChannelId, presence, premiumActive } = input;
  const sorted = [...input.candidates].sort((a, b) => a.instance - b.instance);
  const hasPresence = (c: FollowCandidate) => presence.includes(c.instance);

  const here = sorted.filter((c) => c.online && c.voiceChannelId === voiceChannelId);
  const ownHere = here.find(hasPresence);
  if (ownHere) return { kind: "instance", instance: ownHere.instance };
  if (here.length) return { kind: "blocked", instance: here[0].instance };

  const usable = sorted.filter(
    (c) =>
      hasPresence(c) &&
      c.online &&
      c.inGuild &&
      (!c.premium || premiumActive) &&
      (c.allowedChannels.length === 0 || c.allowedChannels.includes(voiceChannelId)) &&
      !isBusyElsewhere(c, voiceChannelId)
  );
  const pick = usable.sort((a, b) => Number(Boolean(a.voiceChannelId)) - Number(Boolean(b.voiceChannelId)) || a.instance - b.instance)[0];
  return pick ? { kind: "instance", instance: pick.instance } : { kind: "none" };
}
