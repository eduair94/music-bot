import { EconomyAccount } from "../models/EconomyAccount";
import { EconomyTx, type IEconomyTx } from "../models/EconomyTx";
import { isDebit, type LedgerStep, type LedgerStore, type StepResult, type TxRecord } from "./ledger";

/** How many applied step ids an account remembers: far more than any transaction in flight. */
export const RECENT_TX = 100;

type Filter = Record<string, unknown>;
type Update = Record<string, Record<string, unknown>>;

/**
 * The filter and update of one account change: coins and items as `$inc`,
 * each negative amount guarded by a `$gte` in the filter, `net` kept equal
 * to wallet + vault. Shared by the ledger and the single-account actions.
 */
export function accountChange(step: LedgerStep): { filter: Filter; update: Update } {
  const filter: Filter = { userId: step.userId, ...(step.where ?? {}) };
  const inc: Record<string, number> = {};
  const add = (path: string, amount: number) => {
    if (amount) inc[path] = (inc[path] ?? 0) + amount;
  };
  const wallet = step.wallet ?? 0;
  const vault = step.vault ?? 0;
  add("wallet", wallet);
  add("vault", vault);
  add("net", wallet + vault);
  if (wallet < 0) filter.wallet = { $gte: -wallet };
  if (vault < 0) filter.vault = { $gte: -vault };
  for (const [item, quantity] of Object.entries(step.items ?? {})) {
    add(`items.${item}`, quantity);
    if (quantity < 0) filter[`items.${item}`] = { $gte: -quantity };
  }
  for (const [path, amount] of Object.entries(step.inc ?? {})) add(path, amount);
  const update: Update = {};
  if (Object.keys(inc).length) update.$inc = inc;
  if (step.set && Object.keys(step.set).length) update.$set = { ...step.set };
  return { filter, update };
}

function toRecord(doc: IEconomyTx): TxRecord {
  return {
    id: doc._id,
    kind: doc.kind,
    steps: doc.steps,
    status: doc.status,
    failedStep: doc.failedStep ?? null,
    undone: Boolean(doc.undone)
  };
}

export const mongoLedger: LedgerStore = {
  async applyStep(stepId: string, step: LedgerStep): Promise<StepResult> {
    const { filter, update } = accountChange(step);
    filter.recentTx = { $ne: stepId };
    update.$push = { recentTx: { $each: [stepId], $slice: -RECENT_TX } };
    // A credit may open the account; a debit needs it to exist with the coins.
    const upsert = !isDebit(step);
    try {
      const res = await EconomyAccount.updateOne(filter, update, { upsert }).exec();
      if (res.matchedCount === 1 || res.upsertedCount === 1) return "applied";
    } catch (error) {
      // An upsert that met the existing account (already applied there): read below.
      if ((error as { code?: number })?.code !== 11000) throw error;
    }
    const doc = await EconomyAccount.findOne({ userId: step.userId }, { recentTx: 1 }).lean<{ recentTx?: string[] }>().exec();
    return doc?.recentTx?.includes(stepId) ? "already" : "refused";
  },

  async createTx(tx) {
    try {
      const doc = await EconomyTx.create({ _id: tx.id, kind: tx.kind, steps: tx.steps, status: "pending" });
      return toRecord(doc.toObject() as IEconomyTx);
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      const existing = await EconomyTx.findById(tx.id).lean<IEconomyTx>().exec();
      if (!existing) throw error;
      return toRecord(existing);
    }
  },

  async loadTx(id) {
    const doc = await EconomyTx.findById(id).lean<IEconomyTx>().exec();
    return doc ? toRecord(doc) : null;
  },

  async markDone(id) {
    await EconomyTx.updateOne({ _id: id, status: "pending" }, { $set: { status: "done" } }).exec();
  },

  async markFailed(id, failedStep) {
    await EconomyTx.updateOne({ _id: id, status: "pending" }, { $set: { status: "failed", failedStep } }).exec();
  },

  async markUndone(id) {
    await EconomyTx.updateOne({ _id: id }, { $set: { undone: true } }).exec();
  },

  async unfinished(before, limit) {
    const docs = await EconomyTx.find({
      createdAt: { $lt: before },
      $or: [{ status: "pending" }, { status: "failed", undone: false }]
    })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean<IEconomyTx[]>()
      .exec();
    return docs.map(toRecord);
  }
};
