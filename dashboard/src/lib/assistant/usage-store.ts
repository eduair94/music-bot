import "server-only";
import type { UsageStore } from "../../../../shared/ai/claudeCredits";
import { ClaudeUsage } from "../models/ClaudeUsage";
import { connectToDatabase } from "../mongodb";
import { utcDayStart } from "./limits";

/** A slow ledger must not hold up a chat: the budget check fails closed on timeout. */
const READ_TIMEOUT_MS = 3000;

/**
 * The credit pool's usage ledger for the dashboard process: the same
 * `claudeusage` collection the bot writes, so per-key monthly caps and the
 * daily assistant budget see every call from both.
 */
export const dashboardUsageStore: UsageStore = {
  async spendByKey(month) {
    await connectToDatabase();
    const rows: Array<{ _id: string; cost: number }> = await ClaudeUsage.aggregate([
      { $match: { month } },
      { $group: { _id: "$key", cost: { $sum: "$costUsd" } } },
    ])
      .option({ maxTimeMS: READ_TIMEOUT_MS })
      .exec();
    return Object.fromEntries(rows.map((r) => [r._id, r.cost || 0]));
  },
  async record(row) {
    await connectToDatabase();
    await ClaudeUsage.create({ ...row, createdAt: new Date() });
  },
};

/** USD the site assistant has spent since 00:00 UTC today, summed over every credit key. */
export async function siteAssistantSpendToday(now: number = Date.now()): Promise<number> {
  await connectToDatabase();
  const dayStart = utcDayStart(now);
  const rows: Array<{ cost: number }> = await ClaudeUsage.aggregate([
    // `month` is UTC like the day, and leads the collection's only index.
    { $match: { month: dayStart.toISOString().slice(0, 7), feature: "site_assistant", createdAt: { $gte: dayStart } } },
    { $group: { _id: null, cost: { $sum: "$costUsd" } } },
  ])
    .option({ maxTimeMS: READ_TIMEOUT_MS })
    .exec();
  return rows[0]?.cost || 0;
}
