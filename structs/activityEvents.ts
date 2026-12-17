/**
 * Listening activity that feature modules may react to (economy quests,
 * future achievements…) without core music importing any module: the music
 * side emits here, modules subscribe from their setup.
 *
 * Emitted by services/levels/tracker.ts on every bot, private ones too. A
 * listening minute is emitted once per person and minute across the whole
 * fleet (the tracker claims each minute in Redis first), so subscribers must
 * NOT limit themselves to the primary.
 *
 * Listeners never break the emitter: errors (thrown or rejected) are logged.
 */

export interface ActivityEventMap {
  /** A person heard a minute of music with Bypass in a voice channel. */
  listenMinute: { userId: string; guildId: string };
  /** A song a person asked for started (autoplay, radio picks and loops do not count). */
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
