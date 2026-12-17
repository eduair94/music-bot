/**
 * What the listening tracker (tracker.ts) tells the rest of the bot, so
 * features built on listening (server stats, taste match…) subscribe here
 * instead of the tracker knowing about them.
 *
 * Every person's minute is claimed fleet-wide before it is paid, so across all
 * Bypass processes each listening minute is emitted exactly once: a subscriber
 * that stores what it gets counts every minute once, on every instance.
 */

export interface ListeningMinute {
  guildId: string;
  /** The voice channel it played in (null when the queue lost track of it). */
  channelId: string | null;
  /** When the minute was sampled (ms since epoch). */
  at: number;
  /** Lead artist of what played (logic.leadArtist); null for guess-game previews and unknown authors. */
  artist: string | null;
  /** People this process paid for the minute (they could hear it), never empty. */
  userIds: string[];
}

export type ListeningMinuteListener = (minute: ListeningMinute) => void;

const listeners = new Set<ListeningMinuteListener>();

/** Subscribe to listening minutes; returns the unsubscribe function. */
export function onListeningMinute(listener: ListeningMinuteListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tell every subscriber. A throwing subscriber is logged and never reaches the tracker. */
export function emitListeningMinute(minute: ListeningMinute): void {
  for (const listener of listeners) {
    try {
      listener(minute);
    } catch (error) {
      console.warn("[Levels] A listening-minute subscriber failed:", (error as Error)?.message ?? error);
    }
  }
}
