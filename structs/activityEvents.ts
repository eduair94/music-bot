/**
 * Listening activity that feature modules may react to (economy quests,
 * future achievements…) without core music importing any module: the music
 * side emits here, modules subscribe from their setup.
 *
 * Emitted by services/levels/tracker.ts on every bot, private ones too. Each
 * person's listening minute is emitted once across the whole fleet (the
 * tracker claims it in Redis first), from whichever bot played it, so
 * subscribers belong in a module's everyInstance hook, not its setup.
 *
 * Listeners never break the emitter: errors (thrown or rejected) are logged.
 */

/** One minute of music in one voice channel, for the people it was paid to. */
export interface ListeningMinute {
  guildId: string;
  /** The voice channel it played in (null when the queue lost track of it). */
  channelId: string | null;
  /** When the minute was sampled (ms since epoch). */
  at: number;
  /** Lead artist of what played (services/levels/logic leadArtist); null for guess-game previews and unknown authors. */
  artist: string | null;
  /** People paid for this minute (they could hear it), never empty. Each person's minute is claimed fleet-wide first. */
  userIds: string[];
}

export interface ActivityEventMap {
  /** A minute heard with Bypass in a voice channel (server stats, listening quests). */
  listenMinute: ListeningMinute;
  /** A person heard a song they asked for, once per song and day (autoplay and radio picks do not count). */
  songRequested: { userId: string; guildId: string };
}

export type ActivityEvent = keyof ActivityEventMap;
type Listener<K extends ActivityEvent> = (payload: ActivityEventMap[K]) => void | Promise<void>;

const listeners = new Map<ActivityEvent, Set<Listener<any>>>();

let lastWarn = 0;
function warn(event: ActivityEvent, error: unknown): void {
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn(`[ActivityEvents] A "${event}" listener failed:`, (error as Error)?.message ?? error);
}

/** Subscribe; returns the unsubscribe function. */
export function onActivity<K extends ActivityEvent>(event: K, listener: Listener<K>): () => void {
  let set = listeners.get(event);
  if (!set) listeners.set(event, (set = new Set()));
  set.add(listener);
  return () => void set!.delete(listener);
}

export function emitActivity<K extends ActivityEvent>(event: K, payload: ActivityEventMap[K]): void {
  for (const listener of listeners.get(event) ?? []) {
    try {
      const result = listener(payload);
      if (result && typeof (result as Promise<void>).catch === "function") (result as Promise<void>).catch((error) => warn(event, error));
    } catch (error) {
      warn(event, error);
    }
  }
}
