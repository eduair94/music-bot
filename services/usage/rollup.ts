import { BotEvent } from "../../models/BotEvent";
import { MetricsSnapshot } from "../../models/MetricsSnapshot";
import { getRedis } from "../../shared/services/redis";
import { USAGE_DAY_TTL_S, usageKeys, utcDay } from "../../shared/usage";
import { readRolling, readUsageDays, type UsageRedis } from "../../shared/usageRead";
import { DatabaseService } from "../database";
import { type EventDay, rollupDays, usageFromEvents } from "./logic";
import { hashUser, USAGE_LIVE_SINCE_KEY } from "./tracker";

/**
 * Primary only, called by MetricsSnapshotService on every capture:
 *   - backfillUsageOnce: before the tracker existed, the only record of
 *     activity is `botevents` (90-day TTL). Rebuild those days into
 *     `metricssnapshots` (usageSource "events", no listeners) and seed the
 *     Redis day sets of the last 35 days so monthly actives include them.
 *     Runs once (Redis marker).
 *   - rollupUsage: copy yesterday's and today's live numbers from Redis into
 *     `metricssnapshots` (usageSource "live").
 */

const redis = () => getRedis() as unknown as UsageRedis;
const dbReady = () => DatabaseService.getInstance().isReady();

export async function rollupUsage(now = Date.now()): Promise<void> {
  if (!dbReady()) return;
  const liveSince = await getRedis().get(USAGE_LIVE_SINCE_KEY);
  if (!liveSince) return;
  const liveDay = liveSince.slice(0, 10);
  const days = await readUsageDays(redis(), rollupDays(now).filter((d) => d >= liveDay));
  if (!days) return;
  for (const { date, ...usage } of days) {
    const rolling = await readRolling(redis(), date);
    if (!rolling) return;
    await MetricsSnapshot.updateOne({ date }, { $set: { ...usage, ...rolling, usageSource: "live" } }, { upsert: true });
  }
}

let backfillDone = false;

interface EventDayRow {
  _id: string;
  guilds: (string | null)[];
  commandUsers: (string | null)[];
  requesters: (string | null)[];
  plays: number;
}

const clean = (ids: (string | null | undefined)[]): string[] => ids.filter((id): id is string => typeof id === "string" && id.length > 0);

export async function backfillUsageOnce(now = Date.now()): Promise<void> {
  if (backfillDone || !dbReady()) return;
  const r = getRedis();
  if (await r.get(usageKeys.backfilled)) {
    backfillDone = true;
    return;
  }
  const liveSince = await r.get(USAGE_LIVE_SINCE_KEY);
  if (!liveSince) return;
  const cutoff = new Date(liveSince);
  const liveDay = liveSince.slice(0, 10);

  const rows = await BotEvent.aggregate<EventDayRow>([
    { $match: { ts: { $lt: cutoff }, $or: [{ kind: "command" }, { kind: "track", event: "start" }] } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m-%d", date: "$ts" } },
        guilds: { $addToSet: "$guildId" },
        commandUsers: { $addToSet: { $cond: [{ $eq: ["$kind", "command"] }, "$userId", null] } },
        requesters: { $addToSet: { $cond: [{ $eq: ["$kind", "track"] }, "$requestedById", null] } },
        plays: { $sum: { $cond: [{ $eq: ["$kind", "track"] }, 1, 0] } }
      }
    }
  ]);
  const days: EventDay[] = rows.map((row) => ({
    date: row._id,
    guilds: clean(row.guilds),
    commandUsers: clean(row.commandUsers),
    requesters: clean(row.requesters),
    plays: row.plays
  }));

  // History: every day before the tracker started.
  const ops = usageFromEvents(days)
    .filter((u) => u.date < liveDay)
    .map(({ date, ...fields }) => ({
      updateOne: { filter: { date }, update: { $set: { ...fields, usageSource: "events" as const } }, upsert: true }
    }));
  if (ops.length) await MetricsSnapshot.bulkWrite(ops, { ordered: false });

  // Redis: recent day sets, so weekly/monthly unions include people from before the tracker.
  const seedFrom = utcDay(now - 35 * 86_400_000);
  const p = r.pipeline();
  let seeded = 0;
  for (const d of days) {
    if (d.date < seedFrom) continue;
    seeded++;
    const expireAt = Math.floor(Date.parse(`${d.date}T00:00:00.000Z`) / 1000) + USAGE_DAY_TTL_S;
    const commandUsers = d.commandUsers.map(hashUser);
    const users = [...new Set([...commandUsers, ...d.requesters.map(hashUser)])];
    const add = (kind: "guilds" | "users" | "commandUsers", members: string[]) => {
      if (!members.length) return;
      p.sadd(usageKeys.set(d.date, kind), ...members);
      p.expireat(usageKeys.set(d.date, kind), expireAt);
    };
    add("guilds", d.guilds);
    add("users", users);
    add("commandUsers", commandUsers);
    // The tracker's own day already counts plays since it started: add the earlier ones.
    if (d.date === liveDay) p.hincrby(usageKeys.day(d.date), "plays", d.plays);
    else p.hset(usageKeys.day(d.date), "plays", d.plays);
    p.expireat(usageKeys.day(d.date), expireAt);
  }
  p.set(usageKeys.backfilled, new Date(now).toISOString());
  await p.exec();
  backfillDone = true;
  console.log(`[Usage] Backfilled ${ops.length} days from botevents into metricssnapshots, seeded ${seeded} days in Redis`);
}
