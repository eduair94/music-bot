/**
 * Where a newly added song goes in a running queue: the one ordering rule
 * every way of adding songs shares (services/discordPlayer.ts `play`, and the
 * rest of a collection behind its first song).
 *
 * - "Play next" (/playnext, /playnow, the Play next buttons) goes to the front.
 * - A priority add (a member with the Founder `priority_queue` perk) goes
 *   ahead of every plain song still waiting, but behind the priority and
 *   play-next songs at the front of the queue (first in, first out among
 *   priority songs). At most PRIORITY_SONGS_WAITING of one member's songs
 *   wait ahead at once: a long playlist puts its first songs ahead and the
 *   rest in at the end like anyone's, so one Founder can't hold the line.
 * - Anything else is appended.
 * - Songs the bot chose by itself (autoplay's next pick, an AI radio's batch)
 *   wait behind every song a person asked for, however that song was added.
 *
 * A song's place is kept on its track's metadata (beside `autoplay` and
 * `aiRadio`). Every add builds its own Track objects (the player's query
 * cache is off: services/discordPlayer.ts PLAYER_OPTIONS), so a mark never
 * shows on someone else's add of the same link. Only the run of marked songs at the front counts: after /move,
 * /shuffle or the dashboard put a priority song among the plain ones, it
 * waits where it was put, and the next priority add still goes ahead of
 * every plain song. A mark is used up when its song starts: a looped queue
 * re-adds it as a plain song.
 */

/** How a waiting song was added. */
export interface QueuePlacement {
  /** Added by a member with the priority-queue perk. */
  priority?: boolean;
  /** Asked to play next. */
  playNext?: boolean;
}

import { type GuildQueue, QueueRepeatMode, type Track } from "discord-player";
import { PRIORITY_SONGS_WAITING } from "../shared/queueLimits";

export { PRIORITY_SONGS_WAITING };

/** What the plan needs of a waiting song (a discord-player Track has it). */
interface WaitingSong {
  metadata?: unknown;
  requestedBy?: { id: string } | null;
}

/** What the marks need of a track (a discord-player Track has it). */
interface Markable {
  metadata?: unknown;
  setMetadata(metadata: unknown): void;
}

/**
 * Index for a priority song among the songs waiting: right behind the run
 * of priority and play-next songs at the front, so before the first plain
 * song. Pure.
 */
export function priorityInsertIndex(waiting: ReadonlyArray<QueuePlacement | null | undefined>): number {
  const firstPlain = waiting.findIndex((slot) => !slot?.priority && !slot?.playNext);
  return firstPlain === -1 ? waiting.length : firstPlain;
}

/**
 * Where `count` new songs go: the first `marked` of them get `placement` and
 * go in at `index` (null: appended), the rest are appended as plain adds.
 * Pure.
 */
export interface PlacementPlan {
  index: number | null;
  marked: number;
  placement: QueuePlacement;
}

const APPEND: PlacementPlan = { index: null, marked: 0, placement: {} };

/** A song the bot chose by itself: autoplay's (or a station's) next pick, or one of an AI radio's batch. */
export function isAutoplayTrack(track: { metadata?: unknown } | null | undefined): boolean {
  return Boolean(track && metadataOf(track).autoplay);
}

/**
 * Autoplay's own pick: found in seconds, any time. An AI radio's batch is
 * not one: a member started that radio, and asking for it again costs a use.
 */
export function isAutoplayPick(track: { metadata?: unknown } | null | undefined): boolean {
  return Boolean(track && isAutoplayTrack(track) && !metadataOf(track).aiRadio);
}

/**
 * Whether autoplay's own songs give way to one a member asks for. Not on
 * repeat, which is what the members chose to hear again, and not while they
 * vote the next song (services/partyVote): a pick may be on the ballot.
 */
export function autoplayMakesWay(queue: GuildQueue): boolean {
  return queue.repeatMode === QueueRepeatMode.OFF && !metadataOf(queue).voting;
}

/** Where the songs people asked for end: the start of the run of bot-chosen songs at the back (the length when there is none). Pure. */
export function endOfAskedSongs(waiting: ReadonlyArray<WaitingSong>): number {
  let end = waiting.length;
  while (end > 0 && isAutoplayTrack(waiting[end - 1])) end--;
  return end;
}

/** Add songs behind every song people asked for, ahead of the bot's own. */
export function addAsked(queue: GuildQueue, tracks: Track[]): void {
  if (tracks.length === 0) return;
  const waiting = queue.tracks.toArray();
  const end = endOfAskedSongs(waiting);
  if (end === waiting.length) queue.addTrack(tracks);
  else tracks.forEach((track, i) => queue.insertTrack(track, end + i));
}

/** A plain add: appended, or in front of the bot's own songs at the back. */
function planPlain(waiting: ReadonlyArray<WaitingSong>, count: number): PlacementPlan {
  const end = endOfAskedSongs(waiting);
  return end === waiting.length ? APPEND : { index: end, marked: count, placement: {} };
}

export function planPlacement(
  waiting: ReadonlyArray<WaitingSong>,
  count: number,
  options: { next?: boolean; priority?: boolean; requesterId?: string | null }
): PlacementPlan {
  // Play next is everyone's and goes first anyway: no priority mark, so it does not count toward the 10.
  if (options.next) return { index: 0, marked: count, placement: { playNext: true } };
  if (!options.priority) return planPlain(waiting, count);
  const ahead = waiting.filter((song) => placementOf(song).priority && song.requestedBy?.id === options.requesterId).length;
  const marked = Math.min(count, Math.max(0, PRIORITY_SONGS_WAITING - ahead));
  if (marked === 0) return planPlain(waiting, count);
  return { index: priorityInsertIndex(waiting.map((song) => placementOf(song))), marked, placement: { priority: true } };
}

/**
 * How the songs that follow a first one added with `requested` (a
 * collection's rest) are placed: the first `marked` of them take the same
 * mark and go right behind it (at `index` once it has started), the rest are
 * appended as plain adds. Play
 * next keeps the whole collection together; priority stops at the member's
 * PRIORITY_SONGS_WAITING (the first song, already waiting, counts). Pure.
 */
export function planFollowing(
  waiting: ReadonlyArray<WaitingSong>,
  count: number,
  requested: QueuePlacement,
  requesterId: string | null | undefined
): PlacementPlan {
  const plan = planPlacement(waiting, count, { next: requested.playNext, priority: requested.priority, requesterId });
  // Plain songs do not follow the first one: they go behind what others asked for (addAsked).
  return plan.placement.playNext || plan.placement.priority ? plan : APPEND;
}

function metadataOf(track: { metadata?: unknown }): Record<string, unknown> {
  const metadata = track.metadata;
  return metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : {};
}

/** A track's place in the line (no marks = a plain add). */
export function placementOf(track: { metadata?: unknown }): Required<QueuePlacement> {
  const metadata = metadataOf(track);
  return { priority: metadata.priority === true, playNext: metadata.playNext === true };
}

export function isPriorityTrack(track: { metadata?: unknown } | null | undefined): boolean {
  return Boolean(track && placementOf(track).priority);
}

/** Mark songs as added this way, keeping whatever else their metadata holds. */
export function markPlacement(tracks: Iterable<Markable>, placement: QueuePlacement): void {
  const marks: QueuePlacement = {};
  if (placement.priority) marks.priority = true;
  if (placement.playNext) marks.playNext = true;
  if (!marks.priority && !marks.playNext) return;
  for (const track of tracks) track.setMetadata({ ...metadataOf(track), ...marks });
}

/** The song started: its place in the line is used up. */
export function clearPlacement(track: Markable): void {
  const metadata = metadataOf(track);
  if (!("priority" in metadata) && !("playNext" in metadata)) return;
  const { priority: _priority, playNext: _playNext, ...rest } = metadata;
  track.setMetadata(rest);
}
