/**
 * Usage report for the owner console (GET /api/admin/usage): how many servers
 * and people use Bypass and how many voice channels it plays in. Pure: the
 * route reads Redis (live tracker), Mongo (`metricssnapshots` history) and
 * the fleet heartbeats, and hands the raw values here.
 */

import {
  lastUtcDays,
  type UsageDay,
  type UsagePeak,
  type UsageRolling,
  type UsageSource,
  type UsageTotals,
} from "../../../../shared/usage";
import type { UsageActives } from "../../../../shared/usageRead";

export const USAGE_WINDOWS = [7, 30, 90] as const;

export function clampUsageDays(raw: string | null): number {
  const n = Number(raw);
  return (USAGE_WINDOWS as readonly number[]).includes(n) ? n : 30;
}

/** One `metricssnapshots` row, usage fields only. */
export type SnapshotUsageRow = Partial<Omit<UsageDay, "date">> &
  Partial<UsageRolling> & { date: string; usageSource?: UsageSource };

export interface UsageSeriesPoint {
  date: string;
  /** null = no usage data for that day. */
  source: UsageSource | null;
  activeGuilds: number | null;
  activeUsers: number | null;
  /** null before the tracker existed (days rebuilt from events have no listeners). */
  listeners: number | null;
  plays: number | null;
  peakVoiceChannels: number | null;
  listeningMinutes: number | null;
  wauUsers: number | null;
  mauUsers: number | null;
}

export interface UsageReport {
  days: number;
  from: string;
  to: string;
  /** Right now, from the heartbeats; null when Redis is unavailable. */
  live: { voiceChannels: number; listeners: number; online: number } | null;
  /** Distinct actives from the live tracker (today, last 7 and 30 UTC days). */
  actives: { today: UsageActives; d7: UsageActives; d30: UsageActives } | null;
  peak: UsagePeak | null;
  totals: UsageTotals | null;
  /** Sums and maxima over the window's live days. */
  window: { listeningMinutes: number; plays: number; voiceSessions: number; peakVoiceChannels: number; peakListeners: number };
  series: UsageSeriesPoint[];
  /** When the tracker first ran; days before it come from `botevents` (no listeners). */
  liveSince: string | null;
  sources: { redis: boolean; mongo: boolean };
  generatedAt: string;
}

export interface UsageReportInput {
  days: number;
  now: number;
  snapshots: SnapshotUsageRow[];
  /** Today's numbers straight from Redis (fresher than the hourly snapshot). */
  today: UsageDay | null;
  actives: UsageReport["actives"];
  peak: UsagePeak | null;
  totals: UsageTotals | null;
  live: UsageReport["live"];
  liveSince: string | null;
  sources: UsageReport["sources"];
}

const orNull = (v: number | undefined | null): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function buildUsageReport(input: UsageReportInput): UsageReport {
  const dates = lastUtcDays(input.days, input.now);
  const todayDate = dates[dates.length - 1];
  const byDate = new Map(input.snapshots.map((s) => [s.date, s]));
  if (input.today) {
    byDate.set(todayDate, {
      ...byDate.get(todayDate),
      ...input.today,
      wauUsers: input.actives?.d7.users ?? byDate.get(todayDate)?.wauUsers,
      mauUsers: input.actives?.d30.users ?? byDate.get(todayDate)?.mauUsers,
      usageSource: "live",
    });
  }

  const series: UsageSeriesPoint[] = dates.map((date) => {
    const row = byDate.get(date);
    const source = row?.usageSource ?? null;
    if (!row || !source) {
      return {
        date,
        source: null,
        activeGuilds: null,
        activeUsers: null,
        listeners: null,
        plays: null,
        peakVoiceChannels: null,
        listeningMinutes: null,
        wauUsers: null,
        mauUsers: null,
      };
    }
    const live = source === "live";
    return {
      date,
      source,
      activeGuilds: orNull(row.activeGuilds),
      activeUsers: orNull(row.activeUsers),
      listeners: live ? orNull(row.listeners) : null,
      plays: orNull(row.plays),
      peakVoiceChannels: live ? orNull(row.peakVoiceChannels) : null,
      listeningMinutes: live ? orNull(row.listeningMinutes) : null,
      wauUsers: orNull(row.wauUsers),
      mauUsers: orNull(row.mauUsers),
    };
  });

  const window = { listeningMinutes: 0, plays: 0, voiceSessions: 0, peakVoiceChannels: 0, peakListeners: 0 };
  for (const date of dates) {
    const row = byDate.get(date);
    if (!row?.usageSource) continue;
    window.plays += row.plays ?? 0;
    if (row.usageSource !== "live") continue;
    window.listeningMinutes += row.listeningMinutes ?? 0;
    window.voiceSessions += row.voiceSessions ?? 0;
    window.peakVoiceChannels = Math.max(window.peakVoiceChannels, row.peakVoiceChannels ?? 0);
    window.peakListeners = Math.max(window.peakListeners, row.peakListeners ?? 0);
  }

  return {
    days: input.days,
    from: dates[0],
    to: todayDate,
    live: input.live,
    actives: input.actives,
    peak: input.peak,
    totals: input.totals,
    window,
    series,
    liveSince: input.liveSince,
    sources: input.sources,
    generatedAt: new Date(input.now).toISOString(),
  };
}
