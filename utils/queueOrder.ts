/**
 * Where a newly added song goes in a running queue: the one ordering rule
 * every way of adding songs shares (services/discordPlayer.ts `play`, and the
 * rest of a collection behind its first song).
 *
 * - "Play next" (/playnext, /playnow, the Play next buttons) goes to the front.
 * - A priority add (a member with the Founder `priority_queue` perk) goes
 *   ahead of every plain song still waiting, but behind the priority and
 *   play-next songs at the front of the queue (first in, first out among
 *   priority songs).
 * - Anything else is appended.
 *
 * A song's place is kept on its track's metadata (beside `autoplay` and
 * `aiRadio`). Only the run of marked songs at the front counts: after /move,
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

/** What `insertIndexFor` needs of a queue (a discord-player GuildQueue has it). */
interface WaitingLine {
  tracks: { toArray(): ReadonlyArray<{ metadata?: unknown }> };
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

/** Where to insert songs added with these options, or null to append them. */
export function insertIndexFor(queue: WaitingLine, options: { next?: boolean; priority?: boolean }): number | null {
  if (options.next) return 0;
  if (options.priority) return priorityInsertIndex(queue.tracks.toArray().map((track) => placementOf(track)));
  return null;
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
