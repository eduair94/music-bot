import { type GuildQueue, QueueRepeatMode, type Track } from "discord-player";
import type { GuildMember } from "discord.js";
import { isUnchosenPick } from "../services/autoplay";
import type { PlayResult, QueueMetadata } from "../services/discordPlayer";
import { cutOffSong } from "./cutOff";
import { canUse } from "./permissions";

/**
 * The autoplay songs waiting ahead of `asked`, when it may take the place of
 * the one playing; null when it waits its turn. Only a song autoplay picked by
 * itself, heard right now, gives way: nobody's request does, nor a song the
 * room voted for or somebody went back or jumped to, nor the songs of a radio, a game or listen along, nor a looped queue.
 */
function picksInTheWay(queue: GuildQueue, asked: Track): Track[] | null {
  const metadata = (queue.metadata ?? {}) as QueueMetadata;
  if (queue.deleted || metadata.radio || metadata.guessGame || metadata.follow) return null;
  if (queue.repeatMode !== QueueRepeatMode.OFF || !isUnchosenPick(queue.currentTrack)) return null;
  // Between two songs `currentTrack` already names the next one. During a seek or an effect
  // change the player holds a replay of this song: a skip then would replay it over the asked one.
  if (!queue.node.isPlaying() || queue.isTransitioning() || queue.node.tasksQueue.size > 0) return null;

  const waiting = queue.tracks.toArray();
  const place = waiting.findIndex((track) => track.id === asked.id);
  const ahead = waiting.slice(0, Math.max(0, place));
  return place >= 0 && ahead.every(isUnchosenPick) ? ahead : null;
}

/**
 * A song somebody asked for goes before what autoplay chose by itself: ends
 * the autoplay song playing (and drops the ones it lined up ahead) so that the
 * song just added starts. The member needs the "skip" permission, as with
 * /playnow, and an open party vote keeps the song it is about. False when the
 * song waits its turn as usual.
 */
export async function playOverAutoplay(member: GuildMember, result: PlayResult): Promise<boolean> {
  const { queue, track, position } = result;
  if (position === 0 || !picksInTheWay(queue, track)) return false;
  const playing = queue.currentTrack;
  // Loaded here: the vote cards are built on the play flow, which uses this file.
  const [{ hasRound }, verdict] = await Promise.all([import("../services/partyVote"), canUse(member, "skip")]);
  if (!verdict.ok || hasRound(queue.guild.id)) return false;

  // The queue may have moved on meanwhile.
  const picks = queue.currentTrack === playing ? picksInTheWay(queue, track) : null;
  if (!picks) return false;
  for (const pick of picks) queue.removeTrack(pick);
  cutOffSong(queue);
  return true;
}
