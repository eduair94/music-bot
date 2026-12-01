/**
 * Redis reads for usage numbers (shared/usage.ts), used by the bot's daily
 * rollup and by the dashboard. Takes a minimal Redis shape so the bot's and
 * the dashboard's ioredis copies both fit. Server-only (does I/O), but no
 * Node imports.
 */

import {
  daysEndingOn,
  type UsageDay,
  usageDayFrom,
  usageKeys,
  type UsagePeak,
  usagePeakFrom,
  type UsageRolling,
  type UsageTotals,
  usageTotalsFrom
} from "./usage";

type ExecResult = [Error | null, unknown][] | null;

interface PipelineLike {
  hgetall(key: string): unknown;
  scard(key: string): unknown;
  sunionstore(destination: string, ...keys: string[]): unknown;
  del(key: string): unknown;
  exec(): Promise<ExecResult>;
}

export interface UsageRedis {
  pipeline(): PipelineLike;
  multi(): PipelineLike;
}

const SET_KINDS = ["guilds", "users", "listeners", "commandUsers"] as const;

const asHash = (v: unknown): Record<string, string> => (v && typeof v === "object" ? (v as Record<string, string>) : {});
const asNum = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);

/** Day hashes and set sizes for each date; null when Redis is unreachable. */
export async function readUsageDays(redis: UsageRedis, dates: string[]): Promise<UsageDay[] | null> {
  if (!dates.length) return [];
  const p = redis.pipeline();
  for (const date of dates) {
    p.hgetall(usageKeys.day(date));
    for (const kind of SET_KINDS) p.scard(usageKeys.set(date, kind));
  }
  const res = await p.exec();
  // ioredis reports a dead connection as one error per command, not a rejection.
  if (!res || (res.length > 0 && res.every(([error]) => error))) return null;
  const per = 1 + SET_KINDS.length;
  return dates.map((date, i) => {
    const at = (k: number) => {
      const [error, value] = res[i * per + k] ?? [null, null];
      return error ? null : value;
    };
    return usageDayFrom(date, asHash(at(0)), {
      guilds: asNum(at(1)),
      users: asNum(at(2)),
      listeners: asNum(at(3)),
      commandUsers: asNum(at(4))
    });
  });
}

/** Distinct members across several day sets (SUNIONSTORE into a throwaway key, then delete it). */
async function unionCounts(redis: UsageRedis, groups: string[][]): Promise<number[] | null> {
  const tmp = `usage:tmp:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
  const m = redis.multi();
  groups.forEach((keys, i) => {
    m.sunionstore(`${tmp}:${i}`, ...keys);
    m.del(`${tmp}:${i}`);
  });
  const res = await m.exec();
  if (!res) return null;
  return groups.map((_, i) => {
    const [error, value] = res[i * 2] ?? [null, null];
    return error ? 0 : asNum(value);
  });
}

export interface UsageActives {
  guilds: number;
  users: number;
  listeners: number;
}

/** Distinct servers, users and listeners over the `days` UTC days ending on `endDate`. */
export async function readActives(redis: UsageRedis, endDate: string, days: number): Promise<UsageActives | null> {
  const dates = daysEndingOn(endDate, days);
  const counts = await unionCounts(
    redis,
    (["guilds", "users", "listeners"] as const).map((kind) => dates.map((d) => usageKeys.set(d, kind)))
  );
  if (!counts) return null;
  return { guilds: counts[0], users: counts[1], listeners: counts[2] };
}

/** Weekly and monthly actives ending on a day (for the daily snapshot). */
export async function readRolling(redis: UsageRedis, date: string): Promise<UsageRolling | null> {
  const week = daysEndingOn(date, 7);
  const month = daysEndingOn(date, 30);
  const counts = await unionCounts(redis, [
    week.map((d) => usageKeys.set(d, "guilds")),
    week.map((d) => usageKeys.set(d, "users")),
    month.map((d) => usageKeys.set(d, "guilds")),
    month.map((d) => usageKeys.set(d, "users"))
  ]);
  if (!counts) return null;
  return { wauGuilds: counts[0], wauUsers: counts[1], mauGuilds: counts[2], mauUsers: counts[3] };
}

/** All-time peaks and lifetime totals; null when Redis is unreachable. */
export async function readPeakAndTotals(redis: UsageRedis): Promise<{ peak: UsagePeak; totals: UsageTotals } | null> {
  const p = redis.pipeline();
  p.hgetall(usageKeys.peak);
  p.hgetall(usageKeys.totals);
  const res = await p.exec();
  if (!res || res.every(([error]) => error)) return null;
  const [[e1, peak], [e2, totals]] = res;
  return { peak: usagePeakFrom(e1 ? null : asHash(peak)), totals: usageTotalsFrom(e2 ? null : asHash(totals)) };
}
