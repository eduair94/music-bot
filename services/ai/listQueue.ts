import type { GuildQueue, Track } from "discord-player";
import { markPlacement } from "../../utils/queueOrder";

/**
 * Which waiting songs came from which /ai playlist. The list's id is kept on
 * each track's metadata, beside `autoplay` and `aiRadio`, so a second ask can
 * tell the songs of the first from everyone else's, and "Play now" can find
 * its own.
 */

/** The AI playlist a track was queued by, or null. */
export function aiListOf(track: Pick<Track, "metadata"> | null | undefined): string | null {
  return (track?.metadata as { aiList?: string } | null | undefined)?.aiList ?? null;
}

export function markAiList(tracks: Iterable<Track>, id: string): void {
  for (const track of tracks) track.setMetadata({ ...((track.metadata as object | null) ?? {}), aiList: id });
}

/** Put a list's waiting songs at the front, in their order. False when none wait. */
export function bringListForward(queue: GuildQueue, id: string): boolean {
  const waiting = queue.tracks.toArray();
  const list = waiting.filter((track) => aiListOf(track) === id);
  if (list.length === 0) return false;
  markPlacement(list, { playNext: true });
  // In one go: moving them one by one tells every listener of the queue that 20 songs were removed and added.
  queue.tracks.store = [...list, ...waiting.filter((track) => aiListOf(track) !== id)];
  return true;
}

/**
 * Put a list just queued ahead of the member's own earlier AI playlists, when
 * nothing else waits: asking for another list means they want that one
 * instead, and nobody else's song is pushed back. True when it moved.
 */
export function bringAheadOfOwnLists(queue: GuildQueue, id: string, userId: string): boolean {
  const others = queue.tracks.toArray().filter((track) => aiListOf(track) !== id);
  const own = others.length > 0 && others.every((track) => aiListOf(track) !== null && track.requestedBy?.id === userId);
  return own && bringListForward(queue, id);
}
