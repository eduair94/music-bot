import { withTimeout } from "../growth/logic";
import type { ResumeSnapshot } from "./logic";

/**
 * A process that is killed (out of memory, a crash, the machine going down)
 * never gets to save its sessions the way a shutdown does (./sessions.ts).
 * So while music plays, what each session looks like is also stored every few
 * seconds, and the next start continues from the last of those.
 */

const EVERY_MS = 15_000;
/**
 * Nothing is stored right after a start: a session that takes the bot down as
 * soon as it is back must not be there to do it again.
 */
const FIRST_AFTER_MS = 60_000;
/** How long a shutdown waits for a write that is under way. */
const STOP_TIMEOUT_MS = 1_000;

/** The parts of a snapshot that change just because the song goes on. */
export type Position = Pick<ResumeSnapshot, "guildId" | "savedAt" | "positionMs" | "streamMs">;

/** What to write to bring the stored sessions up to date. */
export interface CheckpointChanges {
  /** New, or changed in more than the position. */
  saved: ResumeSnapshot[];
  /** The same session, further along. */
  moved: Position[];
  /** Servers whose session is over. */
  ended: string[];
}

export interface CheckpointStore {
  update(botId: string, changes: CheckpointChanges): Promise<void>;
}

const position = ({ guildId, savedAt, positionMs, streamMs }: ResumeSnapshot): Position => ({ guildId, savedAt, positionMs, streamMs });

/** A session without its position: equal texts mean only the song went on. */
const contentOf = (snapshot: ResumeSnapshot): string => JSON.stringify({ ...snapshot, savedAt: 0, positionMs: 0, streamMs: 0 });

/** Compares the live sessions with `stored` (server -> contentOf what was written last). */
export function checkpointChanges(stored: ReadonlyMap<string, string>, live: readonly ResumeSnapshot[]): CheckpointChanges {
  const same = (snapshot: ResumeSnapshot) => stored.get(snapshot.guildId) === contentOf(snapshot);
  const guilds = new Set(live.map((snapshot) => snapshot.guildId));
  return {
    saved: live.filter((snapshot) => !same(snapshot)),
    moved: live.filter(same).map(position),
    ended: [...stored.keys()].filter((guildId) => !guilds.has(guildId))
  };
}

let running: { stop: () => Promise<void> } | null = null;

/** Start storing what `read` finds, for `botId`. A second call replaces the first. */
export function startCheckpoints(botId: string, store: CheckpointStore, read: () => ResumeSnapshot[]): void {
  void running?.stop();
  const stored = new Map<string, string>();
  let writing: Promise<void> | null = null;
  let warned = false;

  const round = async (): Promise<void> => {
    const live = read();
    const changes = checkpointChanges(stored, live);
    if (!live.length && !changes.ended.length) return;
    try {
      await store.update(botId, changes);
      stored.clear();
      for (const snapshot of live) stored.set(snapshot.guildId, contentOf(snapshot));
      warned = false;
    } catch (error) {
      // What was written is unknown: everything is written again next time.
      for (const { guildId } of live) stored.set(guildId, "");
      if (!warned) console.warn("[Resume] Could not store the sessions in progress:", (error as Error)?.message ?? error);
      warned = true;
    }
  };
  const tick = () => {
    writing ??= round().finally(() => {
      writing = null;
    });
  };

  let timer: NodeJS.Timeout = setTimeout(() => {
    tick();
    timer = setInterval(tick, EVERY_MS);
    timer.unref();
  }, FIRST_AFTER_MS);
  timer.unref();
  running = {
    stop: async () => {
      // Clears either kind of timer.
      clearTimeout(timer);
      if (writing) await withTimeout(writing, STOP_TIMEOUT_MS, undefined);
    }
  };
}

/** Stop, once a write under way is done: a shutdown stores the sessions itself. */
export async function stopCheckpoints(): Promise<void> {
  const stopping = running?.stop();
  running = null;
  await stopping;
}
