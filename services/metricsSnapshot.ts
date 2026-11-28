import { Client } from "discord.js";
import { MetricsSnapshot } from "../models/MetricsSnapshot";
import { PatreonUser } from "../models/PatreonUser";
import { DatabaseService } from "./database";
import { backfillUsageOnce, rollupUsage } from "./usage/rollup";

/**
 * MetricsSnapshotService — captures one daily metrics snapshot so the dashboard
 * can chart real growth over time.
 *
 * Runs an upsert keyed by the UTC calendar day, so repeated runs within a day
 * (startup + interval) keep refining that day's numbers rather than duplicating.
 * Each run also rolls the usage tracker's Redis counts (daily actives, voice
 * channels, listeners) into the same rows: see services/usage/rollup.ts.
 */
export class MetricsSnapshotService {
  private static instance: MetricsSnapshotService;
  private client: Client | null = null;
  private timer: NodeJS.Timeout | null = null;

  private constructor() {}

  public static getInstance(): MetricsSnapshotService {
    if (!this.instance) {
      this.instance = new MetricsSnapshotService();
    }
    return this.instance;
  }

  private retry: NodeJS.Timeout | null = null;

  /** Start capturing: one immediately, again after 2 minutes (Mongo may still be connecting), then hourly. */
  public start(client: Client): void {
    this.client = client;
    void this.capture();
    this.retry = setTimeout(() => void this.capture(), 2 * 60 * 1000);
    this.retry.unref?.();
    this.timer = setInterval(() => void this.capture(), 60 * 60 * 1000);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.retry) clearTimeout(this.retry);
    this.timer = null;
    this.retry = null;
  }

  private utcDay(): string {
    return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  }

  private async capture(): Promise<void> {
    if (!this.client) return;
    if (!DatabaseService.getInstance().isReady()) return;

    try {
      const guilds = this.client.guilds.cache;
      const totalGuilds = guilds.size;
      const totalMembers = guilds.reduce((sum, g) => sum + (g.memberCount || 0), 0);

      const [premiumUsers, founders] = await Promise.all([
        PatreonUser.countDocuments({ isPremium: true }),
        PatreonUser.countDocuments({ isFounder: true }),
      ]);

      await MetricsSnapshot.updateOne(
        { date: this.utcDay() },
        {
          $set: {
            totalGuilds,
            totalMembers,
            premiumUsers,
            founders,
            capturedAt: new Date(),
          },
        },
        { upsert: true }
      );

      console.log(
        `[Metrics] 📈 Snapshot ${this.utcDay()}: ${totalGuilds} servers, ${totalMembers} members, ${premiumUsers} premium`
      );
    } catch (error) {
      console.error("[Metrics] Snapshot capture failed:", error);
    }

    // Usage (active servers/users, voice channels, listeners): never blocks the snapshot above.
    try {
      await backfillUsageOnce();
      await rollupUsage();
    } catch (error) {
      console.error("[Metrics] Usage rollup failed:", error);
    }
  }
}
