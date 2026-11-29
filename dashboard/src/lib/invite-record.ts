/**
 * Server-side half of invite click logging, shared by `/invite` and
 * `/invite/added`: read the request's signals and write the InviteClick to
 * Redis (see shared/growth.ts for the attribution design).
 */
import "server-only";
import { cookies, headers } from "next/headers";
import {
  INVITE_CLICKS_KEY,
  INVITE_CLICKS_MAX,
  INVITE_DAILY_TTL_S,
  inviteDailyKey,
  type InviteClick,
} from "../../../shared/growth";
import { type InviteRequest, isNonHumanRequest, utcDayKey } from "@/lib/invite-click";
import { getRedis } from "@/lib/redis";

/** Clicks older than this can't match a join anyway (window is 30 min); the list just ages out. */
const CLICKS_TTL_S = 30 * 86400;
/** The response never waits longer than this for Redis. */
const REDIS_BUDGET_MS = 300;

/**
 * Drop clicks older than CLICKS_TTL_S from the tail of the list (oldest end).
 * The list's own EXPIRE renews on every push and the 500-entry trim can take
 * months at our volume, so this is what keeps the privacy policy's "at most
 * 30 days" true. Bounded to a few round trips; never throws.
 */
async function pruneOldClicks(redis: NonNullable<ReturnType<typeof getRedis>>): Promise<void> {
  const cutoff = Date.now() - CLICKS_TTL_S * 1000;
  try {
    for (let i = 0; i < 25; i++) {
      const tail = await redis.lindex(INVITE_CLICKS_KEY, -1);
      if (!tail) return;
      let ts = 0;
      try {
        ts = Number((JSON.parse(tail) as Partial<InviteClick>).ts) || 0;
      } catch {
        /* unparsable entry: drop it */
      }
      if (ts >= cutoff) return;
      await redis.rpop(INVITE_CLICKS_KEY);
    }
  } catch {
    /* best effort */
  }
}

/** Store the click for join attribution and the daily per-source counter. Never throws. */
export async function recordClick(click: InviteClick): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  const daily = inviteDailyKey(utcDayKey(click.ts));
  const tx = redis
    .multi()
    .lpush(INVITE_CLICKS_KEY, JSON.stringify(click))
    .ltrim(INVITE_CLICKS_KEY, 0, INVITE_CLICKS_MAX - 1)
    .expire(INVITE_CLICKS_KEY, CLICKS_TTL_S)
    .hincrby(daily, click.ref, 1);
  // Website button counts share the hash under "@<placement>" (see shared/growthReport.ts).
  if (click.placement) tx.hincrby(daily, `@${click.placement}`, 1);
  const write = tx
    .expire(daily, INVITE_DAILY_TTL_S)
    .exec()
    .catch((error: Error) => console.warn("[invite] click not logged:", error.message));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, REDIS_BUDGET_MS);
  });
  await Promise.race([write, budget]);
  // Retention cleanup runs after the write and never delays the response.
  void write.then(() => pruneOldClicks(redis));
  if (timer) clearTimeout(timer);
}

/** The request as `buildInviteClick` wants it, or null for unfurlers, crawlers and prefetches. */
export async function humanInviteRequest(
  searchParams: InviteRequest["searchParams"]
): Promise<InviteRequest | null> {
  const headerStore = await headers();
  const headerMap: Record<string, string | null> = {
    "user-agent": headerStore.get("user-agent"),
    "cf-ipcountry": headerStore.get("cf-ipcountry"),
    "next-router-prefetch": headerStore.get("next-router-prefetch"),
    purpose: headerStore.get("purpose"),
    "sec-purpose": headerStore.get("sec-purpose"),
    "x-purpose": headerStore.get("x-purpose"),
  };
  if (isNonHumanRequest(headerMap)) return null;
  const cookieStore = await cookies();
  const cookieMap = Object.fromEntries(cookieStore.getAll().map((c) => [c.name, c.value]));
  return { searchParams, cookies: cookieMap, headers: headerMap, gaMeasurementId: process.env.NEXT_PUBLIC_GA_ID };
}
