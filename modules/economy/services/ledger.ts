import type { ILedgerStep, TxStatus } from "../models/EconomyTx";

/**
 * The economy's ledger: coin and item moves across accounts that must all
 * happen or none, without Mongo transactions (the database is a single
 * node). How:
 *
 * 1. The transaction is written first (`economytxs`), with its steps.
 * 2. Each step is one atomic account update whose filter holds its
 *    conditions (enough coins or items) and the step id not yet in the
 *    account's `recentTx`; the same update pushes the id. Applying a step
 *    twice is therefore a no-op: retries and recovery are safe.
 * 3. Debits come first. When one is refused, the debits already applied are
 *    given back (their own idempotent "undo" steps) and the transaction is
 *    marked failed. Credits never fail.
 * 4. A recovery sweep finishes transactions a restart cut short: pending
 *    ones are driven again, failed ones whose undo did not finish are undone.
 *
 * The store is an interface so the rules are tested without a database.
 */

export type LedgerStep = ILedgerStep;
export type StepResult = "applied" | "already" | "refused";

export interface TxRecord {
  id: string;
  kind: string;
  steps: LedgerStep[];
  status: TxStatus;
  failedStep: number | null;
  /** Failed and every applied debit given back. */
  undone: boolean;
}

export interface LedgerStore {
  applyStep(stepId: string, step: LedgerStep): Promise<StepResult>;
  /** Insert the transaction, or return the one already stored under that id. */
  createTx(tx: { id: string; kind: string; steps: LedgerStep[] }): Promise<TxRecord>;
  loadTx(id: string): Promise<TxRecord | null>;
  markDone(id: string): Promise<void>;
  markFailed(id: string, failedStep: number): Promise<void>;
  markUndone(id: string): Promise<void>;
  /** Pending, or failed and not undone, older than `before`. */
  unfinished(before: Date, limit: number): Promise<TxRecord[]>;
}

export type TxResult = { ok: true } | { ok: false; failedStep: number };

/** A step that can be refused: it takes coins or items, or carries a condition. */
export function isDebit(step: LedgerStep): boolean {
  if (step.where && Object.keys(step.where).length) return true;
  if ((step.wallet ?? 0) < 0 || (step.vault ?? 0) < 0) return true;
  return Object.values(step.items ?? {}).some((q) => q < 0);
}

/** Debits before credits, or a refused debit could find coins already paid out. */
export function assertDebitsFirst(steps: readonly LedgerStep[]): void {
  let creditSeen = false;
  for (const step of steps) {
    if (isDebit(step)) {
      if (creditSeen) throw new Error("ledger: every debit must come before the credits");
    } else creditSeen = true;
  }
}

const negate = (record: Record<string, number> | undefined) =>
  record ? Object.fromEntries(Object.entries(record).map(([key, value]) => [key, -value])) : undefined;

/** The step that gives back what `step` took (its counters are reversed too). */
export function inverseStep(step: LedgerStep): LedgerStep {
  return {
    userId: step.userId,
    ...(step.wallet ? { wallet: -step.wallet } : {}),
    ...(step.vault ? { vault: -step.vault } : {}),
    ...(step.items ? { items: negate(step.items) } : {}),
    ...(step.inc ? { inc: negate(step.inc) } : {})
  };
}

export const stepId = (txId: string, index: number) => `${txId}:${index}`;
export const undoId = (txId: string, index: number) => `${txId}:${index}:undo`;

async function undo(store: LedgerStore, tx: TxRecord, upTo: number): Promise<void> {
  for (let j = upTo - 1; j >= 0; j--) {
    const result = await store.applyStep(undoId(tx.id, j), inverseStep(tx.steps[j]));
    if (result === "refused") throw new Error(`ledger: undo of ${tx.id}:${j} refused`);
  }
  await store.markUndone(tx.id);
}

/** Apply the transaction's steps (again); safe to call any number of times. */
export async function driveTx(store: LedgerStore, tx: TxRecord): Promise<TxResult> {
  if (tx.status === "done") return { ok: true };
  if (tx.status === "failed") {
    const failedStep = tx.failedStep ?? tx.steps.length;
    if (!tx.undone) await undo(store, tx, failedStep);
    return { ok: false, failedStep };
  }
  for (let i = 0; i < tx.steps.length; i++) {
    const result = await store.applyStep(stepId(tx.id, i), tx.steps[i]);
    if (result !== "refused") continue;
    if (!isDebit(tx.steps[i])) throw new Error(`ledger: credit ${tx.id}:${i} refused`);
    // Failed first, then the undo: a crash in between leaves "failed, not undone" for the sweep.
    await store.markFailed(tx.id, i);
    await undo(store, tx, i);
    return { ok: false, failedStep: i };
  }
  await store.markDone(tx.id);
  return { ok: true };
}

/**
 * Run a transaction once under `id`. Calling it again with the same id (a
 * retry, a recovery) returns the first outcome and never moves coins twice.
 */
export async function runTx(store: LedgerStore, id: string, kind: string, steps: LedgerStep[]): Promise<TxResult> {
  assertDebitsFirst(steps);
  const tx = await store.createTx({ id, kind, steps });
  return driveTx(store, tx);
}

/** Finish what a restart cut short. Returns how many transactions it touched. */
export async function recoverTxs(store: LedgerStore, olderThanMs: number, nowMs = Date.now(), limit = 100): Promise<number> {
  const stale = await store.unfinished(new Date(nowMs - olderThanMs), limit);
  for (const tx of stale) {
    try {
      await driveTx(store, tx);
    } catch (error) {
      console.warn(`[Economy] Ledger recovery of ${tx.id} failed:`, (error as Error)?.message ?? error);
    }
  }
  return stale.length;
}
