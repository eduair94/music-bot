import { ModerationCase, type IModerationCase } from "../models/ModerationCase";
import { ModerationCounter } from "../models/ModerationCounter";
import { type CaseAction, CASES_PER_PAGE, counterUpdate } from "./caseLogic";
import type { LockdownTarget } from "./lockdownLogic";

/**
 * Storage of moderation cases. Numbers come from one atomic counter per
 * server (caseLogic.counterUpdate), never from counting documents, which two
 * moderators acting at once would both read the same.
 */

export type CaseRecord = IModerationCase;

export interface NewCase {
  guildId: string;
  action: CaseAction;
  targetId: string | null;
  targetName: string | null;
  moderatorId: string;
  reason: string | null;
  scope?: LockdownTarget | null;
  durationMs?: number | null;
  expiresAt?: Date | null;
  pending?: boolean;
  botId?: string | null;
  dmSent?: boolean;
  auto?: boolean;
  causeCase?: number | null;
}

/** The counter part, injectable so tests can run it without Mongo. */
export interface CounterStore {
  findOneAndUpdate(
    filter: { _id: string },
    update: { $inc: { seq: 1 } },
    options: { upsert: true; returnDocument: "after" }
  ): { lean(): PromiseLike<{ seq: number } | null> };
}

/** The next case number of a server: #1 for its first action. */
export async function nextCaseNumber(guildId: string, store: CounterStore = ModerationCounter as unknown as CounterStore): Promise<number> {
  const { filter, update, options } = counterUpdate(guildId);
  const doc = await store.findOneAndUpdate(filter, update, options).lean();
  if (!doc || !Number.isInteger(doc.seq) || doc.seq < 1) throw new Error(`[Moderation] case counter for ${guildId} returned ${JSON.stringify(doc)}`);
  return doc.seq;
}

export async function createCase(input: NewCase): Promise<CaseRecord> {
  const number = await nextCaseNumber(input.guildId);
  const doc = await ModerationCase.create({ ...input, number });
  return doc.toObject();
}

export async function findCase(guildId: string, number: number): Promise<CaseRecord | null> {
  return ModerationCase.findOne({ guildId, number }).lean();
}

/** One page of a server's cases (or one member's), newest first, and how many there are. */
export async function listCases(guildId: string, targetId: string | null, page: number): Promise<{ cases: CaseRecord[]; total: number }> {
  const filter = targetId ? { guildId, targetId } : { guildId };
  const [cases, total] = await Promise.all([
    ModerationCase.find(filter)
      .sort({ number: -1 })
      .skip(page * CASES_PER_PAGE)
      .limit(CASES_PER_PAGE)
      .lean(),
    ModerationCase.countDocuments(filter)
  ]);
  return { cases, total };
}

/** Warnings that still count toward escalation. */
export async function activeWarnings(guildId: string, targetId: string): Promise<number> {
  return ModerationCase.countDocuments({ guildId, targetId, action: "warn", voided: { $ne: true } });
}

/** Counts per action for one member (the /mod cases header). */
export async function caseSummary(guildId: string, targetId: string): Promise<Partial<Record<CaseAction, number>>> {
  const rows = await ModerationCase.aggregate<{ _id: CaseAction; n: number }>([
    { $match: { guildId, targetId, voided: { $ne: true } } },
    { $group: { _id: "$action", n: { $sum: 1 } } }
  ]);
  return Object.fromEntries(rows.map((row) => [row._id, row.n]));
}

export async function updateCase(
  guildId: string,
  number: number,
  change: Partial<Pick<CaseRecord, "reason" | "voided" | "editedBy" | "logChannelId" | "logMessageId" | "dmSent">>
): Promise<CaseRecord | null> {
  return ModerationCase.findOneAndUpdate({ guildId, number }, { $set: change }, { returnDocument: "after" }).lean();
}

/**
 * Closes every temporary ban of this member still waiting for its unban:
 * they were unbanned by hand, or banned again (the newer ban decides).
 */
export async function closePendingBans(guildId: string, targetId: string): Promise<void> {
  await ModerationCase.updateMany({ guildId, targetId, action: "ban", pending: true }, { $set: { pending: false } });
}

/** Temporary bans of this bot that are due, oldest first. */
export async function dueTempBans(botId: string, now: Date, limit = 25): Promise<CaseRecord[]> {
  return ModerationCase.find({ pending: true, botId, expiresAt: { $lte: now } })
    .sort({ expiresAt: 1 })
    .limit(limit)
    .lean();
}

/** Marks one temporary ban done; false when another run already took it. */
export async function claimTempBan(guildId: string, number: number): Promise<boolean> {
  const result = await ModerationCase.updateOne({ guildId, number, pending: true }, { $set: { pending: false } });
  return result.modifiedCount === 1;
}

/** Gives a claimed temporary ban back to the sweep after a passing error. */
export async function releaseTempBan(guildId: string, number: number): Promise<void> {
  await ModerationCase.updateOne({ guildId, number }, { $set: { pending: true } });
}
