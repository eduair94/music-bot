/**
 * Bot side of the Claude credit-key pool. The class itself lives in
 * shared/ai/claudeCredits.ts (the dashboard streams chat through it too); this
 * file adds the Mongo-backed usage store and the process-wide instance, so
 * every existing import from here keeps working.
 */
import { ClaudeUsage } from "../../models/ClaudeUsage";
import { ClaudeCredits as SharedClaudeCredits, type ClaudeCreditsOptions, type UsageStore } from "../../shared/ai/claudeCredits";

export * from "../../shared/ai/claudeCredits";

const mongoUsageStore: UsageStore = {
  async spendByKey(month) {
    const rows: Array<{ _id: string; cost: number }> = await ClaudeUsage.aggregate([
      { $match: { month } },
      { $group: { _id: "$key", cost: { $sum: "$costUsd" } } }
    ]).exec();
    return Object.fromEntries(rows.map((r) => [r._id, r.cost || 0]));
  },
  async record(row) {
    await ClaudeUsage.create({ ...row, createdAt: new Date() });
  }
};

export class ClaudeCredits extends SharedClaudeCredits {
  constructor(opts: Omit<ClaudeCreditsOptions, "store"> & { store?: UsageStore } = {}) {
    super({ ...opts, store: opts.store ?? mongoUsageStore });
  }
}

let shared: ClaudeCredits | null = null;

/** The process-wide pool (created on first use, after env is loaded). */
export function claudeCredits(): ClaudeCredits {
  shared ??= new ClaudeCredits();
  return shared;
}
