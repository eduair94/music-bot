/**
 * Abuse limits for the site assistant: per-IP / per-member / site-wide turn
 * counters, a per-process concurrency gate and a daily USD budget.
 *
 * Counters are fixed windows (`INCR` then `EXPIRE ... NX`) so a limit is one
 * Redis round trip. When Redis is missing or failing, an in-memory store takes
 * over, so a Redis outage never switches the limits off (they become
 * per-process). The daily budget reads spend from the usage ledger and fails
 * closed: if the ledger cannot be read, the assistant stays off.
 *
 * Pure module (no `server-only`, no `@/` imports) so it can be unit tested; the
 * Redis client is injected as a getter.
 */

import type { RateConfig } from "./config";
import { withTimeout } from "../with-timeout";

/** `incr` adds one to `key` and returns the new count; the key expires `windowSec` after its first increment. */
export interface CounterStore {
  incr(key: string, windowSec: number): Promise<number>;
}

/** Entries kept in memory at most; beyond this the oldest counters are dropped so a flood cannot grow the heap. */
const MAX_MEMORY_ENTRIES = 100_000;
const SWEEP_EVERY_MS = 60_000;

/** Process-local counters: key to count and expiry, expired entries swept at most once a minute. */
export function memoryCounterStore(now: () => number = Date.now): CounterStore {
  const entries = new Map<string, { count: number; expiresAt: number }>();
  let nextSweep = 0;
  return {
    async incr(key, windowSec) {
      const t = now();
      if (t >= nextSweep) {
        for (const [k, e] of entries) if (e.expiresAt <= t) entries.delete(k);
        nextSweep = t + SWEEP_EVERY_MS;
      }
      let entry = entries.get(key);
      if (!entry || entry.expiresAt <= t) {
        entries.delete(key);
        if (entries.size >= MAX_MEMORY_ENTRIES) {
          const oldest = entries.keys().next();
          if (!oldest.done) entries.delete(oldest.value);
        }
        entry = { count: 0, expiresAt: t + windowSec * 1000 };
        entries.set(key, entry);
      }
      entry.count += 1;
      return entry.count;
    },
  };
}

/** The slice of an ioredis client the counters use (`redis.multi().incr().expire(k, s, "NX").exec()`). */
export interface RedisCounterLike {
  multi(): {
    incr(k: string): unknown;
    expire(k: string, s: number, mode: "NX"): unknown;
    exec(): Promise<[Error | null, unknown][] | null>;
  };
}

/** A Redis that does not answer in this long counts as down for the call. */
const REDIS_TIMEOUT_MS = 1500;
const WARN_EVERY_MS = 60_000;

/**
 * Counters in Redis, falling back to `fallback` for the call whenever Redis is
 * unavailable: no client, a thrown error, a failed or timed out transaction,
 * or a rejected command (`EXPIRE ... NX` needs Redis 7; on an older server the
 * key would never expire, so that is treated as a failure too). Falls back
 * quietly apart from one warning a minute.
 */
export function redisCounterStore(
  redis: () => RedisCounterLike | null,
  fallback: CounterStore,
  now: () => number = Date.now,
): CounterStore {
  let lastWarn = -Infinity;
  const warn = (reason: string) => {
    const t = now();
    if (t - lastWarn < WARN_EVERY_MS) return;
    lastWarn = t;
    console.warn(`[assistant] Redis rate-limit counters unavailable (${reason}); using in-memory counters`);
  };

  return {
    async incr(key, windowSec) {
      try {
        const client = redis();
        if (!client) throw new Error("no Redis client");
        const tx = client.multi();
        tx.incr(key);
        tx.expire(key, windowSec, "NX");
        const results = await withTimeout(tx.exec(), REDIS_TIMEOUT_MS);
        if (!results || results.length < 2) throw new Error("transaction failed or timed out");
        const [[incrError, count], [expireError]] = results;
        if (incrError || expireError) throw incrError ?? expireError;
        if (typeof count !== "number" || !Number.isFinite(count)) throw new Error("unexpected INCR reply");
        return count;
      } catch (err) {
        warn(err instanceof Error ? err.message : String(err));
        return fallback.incr(key, windowSec);
      }
    },
  };
}

export type LimitVerdict = { ok: true } | { ok: false; code: "rate_limited"; retryAfterSec: number };

interface Counter {
  scope: "anon" | "user" | "userday" | "global";
  id: string;
  windowSec: number;
  cap: number;
}

/**
 * Counts one chat turn against every limit that applies and refuses at the
 * first counter over its cap: anonymous turns count `anon` (per IP) and
 * `global`; signed-in turns count `user`, `userday` (per Discord id) and
 * `global`. A turn refused by an earlier counter does not spend the later ones.
 * `retryAfterSec` is the time to the end of the window that refused, at least 1.
 */
export async function checkTurnLimits(
  store: CounterStore,
  who: { userId: string | null; ip: string },
  rate: RateConfig,
  now: number = Date.now(),
  /** How many messages this turn counts as: one, plus one per image it carries (they cost about the same). */
  weight = 1,
): Promise<LimitVerdict> {
  const counters: Counter[] = who.userId
    ? [
        { scope: "user", id: who.userId, windowSec: 600, cap: rate.userPer10Min },
        { scope: "userday", id: who.userId, windowSec: 86_400, cap: rate.userPerDay },
        { scope: "global", id: "all", windowSec: 3_600, cap: rate.globalPerHour },
      ]
    : [
        { scope: "anon", id: who.ip, windowSec: 600, cap: rate.anonPer10Min },
        { scope: "global", id: "all", windowSec: 3_600, cap: rate.globalPerHour },
      ];

  for (const c of counters) {
    const windowMs = c.windowSec * 1000;
    const window = Math.floor(now / windowMs);
    const key = `siteai:rl:${c.scope}:${c.id}:${window}`;
    const count = Math.max(...(await Promise.all(Array.from({ length: weight }, () => store.incr(key, c.windowSec)))));
    if (count > c.cap) {
      const retryAfterSec = Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000));
      return { ok: false, code: "rate_limited", retryAfterSec };
    }
  }
  return { ok: true };
}

/** Longest client address kept, so a forged header cannot bloat a Redis key. */
const MAX_IP_CHARS = 64;

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text.slice(0, MAX_IP_CHARS) : null;
}

/** `CF-Connecting-IP` (set by Cloudflare), else the first `X-Forwarded-For` hop, else `"unknown"`. */
export function clientIp(headers: Headers): string {
  return trimmed(headers.get("cf-connecting-ip")) ?? trimmed(headers.get("x-forwarded-for")?.split(",")[0]) ?? "unknown";
}

/** Caps simultaneous chats in this process: `tryEnter` before starting one, `leave` when it ends. */
export class ConcurrencyGate {
  private current = 0;

  constructor(private readonly max: number) {}

  tryEnter(): boolean {
    if (this.current >= this.max) return false;
    this.current += 1;
    return true;
  }

  leave(): void {
    if (this.current > 0) this.current -= 1;
  }

  get active(): number {
    return this.current;
  }
}

/** Midnight UTC at the start of the UTC day containing `now`. */
export function utcDayStart(now: number): Date {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const BUDGET_CACHE_MS = 60_000;
/** A spend read slower than this counts as failed, so a stuck ledger cannot hold every chat open. */
const BUDGET_READ_TIMEOUT_MS = 3000;

/**
 * Whether today's spend is still under the daily limit. The spend is read at
 * most once a minute (concurrent callers share one read) and is re-read when
 * the UTC day changes. A read error, or a read that takes longer than
 * `readTimeoutMs`, means "no", and is retried after a minute. The limit is
 * read on every call, so changing it takes effect immediately.
 */
export class DailyBudget {
  /** `spend` is null when the read failed. */
  private cached: { spend: number | null; day: number; expiresAt: number } | null = null;
  private inflight: Promise<{ spend: number | null; day: number; expiresAt: number }> | null = null;

  constructor(
    private readonly readSpendUsd: () => Promise<number>,
    private readonly limitUsd: () => number,
    private readonly now: () => number = Date.now,
    private readonly readTimeoutMs: number = BUDGET_READ_TIMEOUT_MS,
  ) {}

  async allows(): Promise<boolean> {
    const t = this.now();
    const day = utcDayStart(t).getTime();
    let entry = this.cached;
    if (!entry || entry.day !== day || t >= entry.expiresAt) entry = await this.refresh(t, day);
    return entry.spend !== null && entry.spend < this.limitUsd();
  }

  private refresh(t: number, day: number) {
    // `withTimeout` gives null for a rejection or a timeout: both are a failed read.
    this.inflight ??= withTimeout(new Promise<number>((resolve) => resolve(this.readSpendUsd())), this.readTimeoutMs)
      .then(
        (spend) => ({ spend, day, expiresAt: t + BUDGET_CACHE_MS }),
        () => ({ spend: null, day, expiresAt: t + BUDGET_CACHE_MS }),
      )
      .then((entry) => {
        this.cached = entry;
        this.inflight = null;
        return entry;
      });
    return this.inflight;
  }
}
