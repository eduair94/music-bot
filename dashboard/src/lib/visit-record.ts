/**
 * Server half of the first-party page-view beacon (lib/analytics/visit.ts):
 * validate a payload and add it to the day's counters in Redis.
 *
 * Key `site:visit:<YYYY-MM-DD>` (UTC), one hash per day, kept 120 days.
 * Fields, per page path `<p>`:
 *   v|<p>  page views          q|<p>  quick exits (< 10 s visible, never touched)
 *   e|<p>  engaged views       t|<p>  seconds visible (sum)      s|<p>  scroll % (sum)
 * and per day: r|<host> external referrers, l|<locale>, m|phone / m|desktop.
 * Averages are sums divided by v|<p>. Nothing identifies a visitor.
 */
import "server-only";
import { pageBucket, type VisitPayload } from "@/lib/analytics/visit";
export { parseVisit } from "@/lib/analytics/visit";
import { getRedis } from "@/lib/redis";

export const VISIT_TTL_S = 120 * 86400;
export const visitDailyKey = (day: string) => `site:visit:${day}`;
/** A view shorter than this, with no scroll, click or key, counts as a quick exit. */
export const QUICK_EXIT_S = 10;

export function utcDay(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** Add one page view to the day's counters. Never throws. */
export async function recordVisit(visit: VisitPayload, ts = Date.now()): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  const key = visitDailyKey(utcDay(ts));
  const page = pageBucket(visit.p);
  const tx = redis
    .multi()
    .hincrby(key, `v|${page}`, 1)
    .hincrby(key, `t|${page}`, visit.d)
    .hincrby(key, `s|${page}`, visit.s)
    .hincrby(key, `l|${visit.l}`, 1)
    .hincrby(key, `m|${visit.m ? "phone" : "desktop"}`, 1);
  if (visit.e) tx.hincrby(key, `e|${page}`, 1);
  else if (visit.d < QUICK_EXIT_S) tx.hincrby(key, `q|${page}`, 1);
  if (visit.r) tx.hincrby(key, `r|${visit.r}`, 1);
  await tx
    .expire(key, VISIT_TTL_S)
    .exec()
    .catch((error: Error) => console.warn("[visit] not recorded:", error.message));
}
