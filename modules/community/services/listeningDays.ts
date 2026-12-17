import { DatabaseService } from "../../../services/database";
import type { ListeningMinute } from "../../../structs/activityEvents";
import { type IListeningDay, ListeningDay } from "../models/ListeningDay";
import { minuteUpdate, windowDays } from "./listeningLogic";

/**
 * Per-server listening days: stores each listening minute the levels tracker
 * emits and reads a server's last 30 days back. Writes never throw into the
 * tracker; a lost minute only makes a stat a minute short.
 */

const QUERY_TIMEOUT_MS = 5_000;

let lastWarn = 0;
function warn(error: unknown): void {
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn("[Community] Listening minute not stored:", (error as Error)?.message ?? error);
}

export async function recordListeningMinute(minute: ListeningMinute): Promise<void> {
  const write = minuteUpdate(minute);
  if (!write || !DatabaseService.getInstance().isReady()) return;
  // Two bots creating the same day row at once: the loser's upsert hits the unique index, so it retries as an update.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ListeningDay.updateOne(write.filter, write.update, { upsert: true }).exec();
      return;
    } catch (error) {
      if ((error as { code?: number })?.code === 11000 && attempt === 0) continue;
      warn(error);
      return;
    }
  }
}

type Projection = Record<string, 0 | 1>;

async function windowRows(guildId: string, projection: Projection, now: number): Promise<Array<Partial<IListeningDay>>> {
  return ListeningDay.find({ guildId, day: { $in: windowDays(now) } }, { _id: 0, day: 1, ...projection })
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean<Array<Partial<IListeningDay>>>()
    .exec();
}

/** The server's day rows in the window, without the per-member artists (the server view needs none). */
export function serverDays(guildId: string, now = Date.now()): Promise<Array<Partial<IListeningDay>>> {
  return windowRows(guildId, { minutes: 1, hours: 1, channels: 1, users: 1 }, now);
}

/** Only what one or two members' taste needs from the window. */
export function memberDays(guildId: string, userIds: string[], now = Date.now()): Promise<Array<Partial<IListeningDay>>> {
  const projection: Projection = { names: 1 };
  for (const id of userIds) {
    projection[`taste.${id}`] = 1;
    projection[`users.${id}`] = 1;
  }
  return windowRows(guildId, projection, now);
}
