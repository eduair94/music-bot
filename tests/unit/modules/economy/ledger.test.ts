import { describe, expect, it } from "vitest";
import { accountChange } from "../../../../modules/economy/services/ledgerStore";
import {
  assertDebitsFirst,
  inverseStep,
  isDebit,
  type LedgerStep,
  type LedgerStore,
  recoverTxs,
  runTx,
  type StepResult,
  type TxRecord
} from "../../../../modules/economy/services/ledger";

interface FakeAccount {
  wallet: number;
  vault: number;
  items: Record<string, number>;
  flags: Record<string, unknown>;
  recentTx: string[];
}

/**
 * The ledger's store in memory, with the same rules as the Mongo one: a step
 * applies at most once per id, a debit needs the account and the coins or
 * items, a credit may open the account. `crashAfter` throws after that many
 * applied steps, like a restart in the middle of a transaction.
 */
function memoryStore() {
  const accounts = new Map<string, FakeAccount>();
  const txs = new Map<string, TxRecord & { createdAt: number }>();
  let applied = 0;
  const state = { crashAfter: Infinity, clock: 0 };

  const account = (userId: string): FakeAccount => {
    let doc = accounts.get(userId);
    if (!doc) accounts.set(userId, (doc = { wallet: 0, vault: 0, items: {}, flags: {}, recentTx: [] }));
    return doc;
  };

  const store: LedgerStore = {
    async applyStep(id: string, step: LedgerStep): Promise<StepResult> {
      const existing = accounts.get(step.userId);
      if (existing?.recentTx.includes(id)) return "already";
      if (isDebit(step)) {
        if (!existing) return "refused";
        if (existing.wallet + (step.wallet ?? 0) < 0 || existing.vault + (step.vault ?? 0) < 0) return "refused";
        for (const [item, q] of Object.entries(step.items ?? {})) if ((existing.items[item] ?? 0) + q < 0) return "refused";
        for (const [key, value] of Object.entries(step.where ?? {})) if (existing.flags[key] !== value) return "refused";
      }
      if (applied >= state.crashAfter) throw new Error("crash");
      applied++;
      const doc = account(step.userId);
      doc.wallet += step.wallet ?? 0;
      doc.vault += step.vault ?? 0;
      for (const [item, q] of Object.entries(step.items ?? {})) doc.items[item] = (doc.items[item] ?? 0) + q;
      Object.assign(doc.flags, step.set ?? {});
      doc.recentTx.push(id);
      return "applied";
    },
    async createTx(tx) {
      const existing = txs.get(tx.id);
      if (existing) return { ...existing };
      const record = { ...tx, status: "pending" as const, failedStep: null, undone: false, createdAt: state.clock };
      txs.set(tx.id, record);
      return { ...record };
    },
    async loadTx(id) {
      return txs.get(id) ?? null;
    },
    async markDone(id) {
      txs.get(id)!.status = "done";
    },
    async markFailed(id, failedStep) {
      Object.assign(txs.get(id)!, { status: "failed", failedStep });
    },
    async markUndone(id) {
      txs.get(id)!.undone = true;
    },
    async unfinished(before, limit) {
      return [...txs.values()]
        .filter((tx) => tx.createdAt < before.getTime() && (tx.status === "pending" || (tx.status === "failed" && !tx.undone)))
        .slice(0, limit)
        .map((tx) => ({ ...tx }));
    }
  };
  return { store, accounts, txs, state, account };
}

const pay = (from: string, to: string, coins: number): LedgerStep[] => [
  { userId: from, wallet: -coins },
  { userId: to, wallet: coins }
];

describe("economy ledger", () => {
  it("moves coins between accounts once per transaction id", async () => {
    const { store, account } = memoryStore();
    account("a").wallet = 500;
    expect(await runTx(store, "t1", "test", pay("a", "b", 200))).toEqual({ ok: true });
    expect(await runTx(store, "t1", "test", pay("a", "b", 200))).toEqual({ ok: true });
    expect(account("a").wallet).toBe(300);
    expect(account("b").wallet).toBe(200);
  });

  it("refuses a debit the account cannot cover and moves nothing", async () => {
    const { store, account } = memoryStore();
    account("a").wallet = 100;
    expect(await runTx(store, "t1", "test", pay("a", "b", 200))).toEqual({ ok: false, failedStep: 0 });
    expect(account("a").wallet).toBe(100);
    expect(account("b").wallet).toBe(0);
  });

  it("gives back earlier debits when a later one is refused (escrow both sides)", async () => {
    const { store, account, txs } = memoryStore();
    account("a").wallet = 1_000;
    account("b").wallet = 10;
    const steps: LedgerStep[] = [
      { userId: "a", wallet: -300 },
      { userId: "b", wallet: -300 },
      { userId: "pot", wallet: 600 }
    ];
    expect(await runTx(store, "duel", "duel", steps)).toEqual({ ok: false, failedStep: 1 });
    expect(account("a").wallet).toBe(1_000);
    expect(account("b").wallet).toBe(10);
    expect(account("pot").wallet).toBe(0);
    expect(txs.get("duel")).toMatchObject({ status: "failed", failedStep: 1, undone: true });
    // Asking again returns the same answer and moves nothing.
    expect(await runTx(store, "duel", "duel", steps)).toEqual({ ok: false, failedStep: 1 });
    expect(account("a").wallet).toBe(1_000);
  });

  it("checks items and extra conditions like coins", async () => {
    const { store, account } = memoryStore();
    account("seller").items.trout = 2;
    account("victim").wallet = 1_000;
    account("victim").flags.shielded = true;
    expect(await runTx(store, "m", "market", [{ userId: "seller", items: { trout: -3 } }])).toEqual({ ok: false, failedStep: 0 });
    const rob: LedgerStep[] = [
      { userId: "victim", wallet: -100, where: { shielded: false }, set: { shielded: true } },
      { userId: "robber", wallet: 100 }
    ];
    expect((await runTx(store, "r", "rob", rob)).ok).toBe(false);
    account("victim").flags.shielded = false;
    expect((await runTx(store, "r2", "rob", rob)).ok).toBe(true);
    expect(account("victim").flags.shielded).toBe(true);
  });

  it("finishes a transaction a crash cut short, without paying twice", async () => {
    const { store, account, state, txs } = memoryStore();
    account("a").wallet = 500;
    state.crashAfter = 1;
    await expect(runTx(store, "t1", "test", pay("a", "b", 200))).rejects.toThrow("crash");
    expect(account("a").wallet).toBe(300);
    expect(account("b").wallet).toBe(0);
    expect(txs.get("t1")!.status).toBe("pending");

    state.crashAfter = Infinity;
    state.clock = 0;
    expect(await recoverTxs(store, 60_000, 120_000)).toBe(1);
    expect(account("a").wallet).toBe(300);
    expect(account("b").wallet).toBe(200);
    expect(txs.get("t1")!.status).toBe("done");
    expect(await recoverTxs(store, 60_000, 120_000)).toBe(0);
  });

  it("leaves young transactions to the request still running them", async () => {
    const { store, account, state } = memoryStore();
    account("a").wallet = 500;
    state.crashAfter = 1;
    await expect(runTx(store, "t1", "test", pay("a", "b", 200))).rejects.toThrow();
    state.crashAfter = Infinity;
    expect(await recoverTxs(store, 60_000, 30_000)).toBe(0);
  });

  it("finishes the undo of a failed transaction after a crash", async () => {
    const { store, account, state, txs } = memoryStore();
    account("a").wallet = 1_000;
    const steps: LedgerStep[] = [
      { userId: "a", wallet: -300 },
      { userId: "b", wallet: -300 },
      { userId: "pot", wallet: 600 }
    ];
    // Step 0 applies, step 1 is refused, the undo then crashes.
    state.crashAfter = 1;
    await expect(runTx(store, "t", "duel", steps)).rejects.toThrow("crash");
    expect(txs.get("t")).toMatchObject({ status: "failed", undone: false });
    expect(account("a").wallet).toBe(700);

    state.crashAfter = Infinity;
    await recoverTxs(store, 0, 1);
    expect(account("a").wallet).toBe(1_000);
    expect(txs.get("t")!.undone).toBe(true);
  });

  it("insists on debits before credits", () => {
    expect(() => assertDebitsFirst([{ userId: "b", wallet: 5 }, { userId: "a", wallet: -5 }])).toThrow(/debit/);
    expect(() => assertDebitsFirst(pay("a", "b", 5))).not.toThrow();
  });

  it("knows debits from credits and reverses a step", () => {
    expect(isDebit({ userId: "a", wallet: 10 })).toBe(false);
    expect(isDebit({ userId: "a", items: { trout: -1 } })).toBe(true);
    expect(isDebit({ userId: "a", wallet: 10, where: { x: 1 } })).toBe(true);
    expect(inverseStep({ userId: "a", wallet: -10, items: { trout: 2 }, inc: { "stats.rob": 1 }, set: { y: 1 } })).toEqual({
      userId: "a",
      wallet: 10,
      items: { trout: -2 },
      inc: { "stats.rob": -1 }
    });
  });
});

describe("account change (Mongo filter and update)", () => {
  it("guards every negative amount and keeps net in step", () => {
    const { filter, update } = accountChange({ userId: "u", wallet: -50, vault: 20, items: { trout: -2, wood: 3 }, inc: { earned: 5 } });
    expect(filter).toEqual({ userId: "u", wallet: { $gte: 50 }, "items.trout": { $gte: 2 } });
    expect(update.$inc).toEqual({ wallet: -50, vault: 20, net: -30, "items.trout": -2, "items.wood": 3, earned: 5 });
  });

  it("adds conditions and sets", () => {
    const { filter, update } = accountChange({ userId: "u", wallet: 10, where: { "season.id": "2026-12" }, set: { flag: true } });
    expect(filter).toEqual({ userId: "u", "season.id": "2026-12" });
    expect(update.$set).toEqual({ flag: true });
  });
});
