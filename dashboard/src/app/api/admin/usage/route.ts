import { adminJson, requireOwner } from "@/lib/admin-auth";
import { buildUsageReport, clampUsageDays, type SnapshotUsageRow, type UsageReport } from "@/lib/admin/usage";
import { MetricsSnapshot } from "@/lib/models/MetricsSnapshot";
import { connectToDatabase } from "@/lib/mongodb";
import { getPublicStats } from "@/lib/public-stats";
import { getRedis } from "@/lib/redis";
import { lastUtcDays } from "../../../../../../shared/usage";
import { readActives, readPeakAndTotals, readUsageDays, type UsageRedis } from "../../../../../../shared/usageRead";

export const dynamic = "force-dynamic";

/** Matches services/usage/tracker.ts in the bot. */
const LIVE_SINCE_KEY = "usage:liveSince";

const USAGE_FIELDS =
  "date activeGuilds activeUsers listeners commandUsers plays peakVoiceChannels peakListeners listeningMinutes voiceMinutes voiceSessions wauGuilds wauUsers mauGuilds mauUsers usageSource -_id";

/** Live tracker numbers from Redis; null when Redis is unavailable. */
async function readLive(today: string) {
  try {
    const client = getRedis();
    if (!client) return null;
    const redis = client as unknown as UsageRedis;
    const [days, d1, d7, d30, peakTotals, liveSince] = await Promise.all([
      readUsageDays(redis, [today]),
      readActives(redis, today, 1),
      readActives(redis, today, 7),
      readActives(redis, today, 30),
      readPeakAndTotals(redis),
      client.get(LIVE_SINCE_KEY),
    ]);
    if (!days) return null;
    return {
      today: days[0] ?? null,
      actives: d1 && d7 && d30 ? { today: d1, d7, d30 } : null,
      peak: peakTotals?.peak ?? null,
      totals: peakTotals?.totals ?? null,
      liveSince,
    };
  } catch (error) {
    console.error("[admin/usage] Redis unavailable:", error);
    return null;
  }
}

async function readSnapshots(from: string): Promise<SnapshotUsageRow[] | null> {
  try {
    await connectToDatabase();
    return await MetricsSnapshot.find({ date: { $gte: from } }).select(USAGE_FIELDS).sort({ date: 1 }).lean<SnapshotUsageRow[]>();
  } catch (error) {
    console.error("[admin/usage] MongoDB unavailable:", error);
    return null;
  }
}

/** GET /api/admin/usage?days=30 — active servers and users, voice channels and listeners. */
export async function GET(request: Request) {
  const gate = await requireOwner();
  if (!gate.ok) return gate.response;

  const days = clampUsageDays(new URL(request.url).searchParams.get("days"));
  const now = Date.now();
  const dates = lastUtcDays(days, now);
  try {
    const [live, snapshots, stats] = await Promise.all([readLive(dates[dates.length - 1]), readSnapshots(dates[0]), getPublicStats()]);
    const report: UsageReport = buildUsageReport({
      days,
      now,
      snapshots: snapshots ?? [],
      today: live?.today ?? null,
      actives: live?.actives ?? null,
      peak: live?.peak ?? null,
      totals: live?.totals ?? null,
      live: stats ? { voiceChannels: stats.playingNow, listeners: stats.listenersNow, online: stats.online } : null,
      liveSince: live?.liveSince ?? null,
      sources: { redis: live !== null, mongo: snapshots !== null },
    });
    return adminJson(report);
  } catch (error) {
    console.error("[admin/usage] error:", error);
    return adminJson({ error: "Internal server error" }, 500);
  }
}
