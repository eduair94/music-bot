import { type Account, change, type LevelUp, mintIncrements, payLevelUps, readAccount } from "./accounts";
import {
  DAILY_XP,
  dailyDecision,
  depositable,
  levelForXp,
  nextDayStart,
  rewardMultiplier,
  utcDay,
  vaultCapacity,
  withMultiplier
} from "./progressLogic";

/** The daily reward and moving coins between wallet and vault. */

export type DailyResult =
  | { ok: false; reason: "claimed"; nextAt: number }
  | { ok: false; reason: "busy" }
  | { ok: true; coins: number; bonus: number; streak: number; best: number; chest: boolean; streakLost: boolean; levelUps: LevelUp[]; after: Account };

/**
 * Today's daily. The update is conditioned on the last claim day that was
 * read, so two clicks at once pay once: the second finds today already set.
 */
export async function claimDaily(account: Account, premium: boolean, nowMs = Date.now()): Promise<DailyResult> {
  const decision = dailyDecision(account.daily, nowMs);
  if (!decision.ok) return { ok: false, reason: "claimed", nextAt: decision.nextAt };
  const paid = withMultiplier(decision.coins, rewardMultiplier(premium));
  const after = await change({
    userId: account.userId,
    wallet: paid,
    ...(decision.chest ? { items: { chest: 1 } } : {}),
    inc: { xp: DAILY_XP, ...mintIncrements(paid, nowMs) },
    where: { "daily.lastDay": account.daily.lastDay },
    set: { daily: { lastDay: utcDay(nowMs), streak: decision.streak, best: decision.best } }
  });
  if (!after) {
    const fresh = await readAccount(account.userId);
    if (fresh?.daily.lastDay === utcDay(nowMs)) return { ok: false, reason: "claimed", nextAt: nextDayStart(nowMs) };
    return { ok: false, reason: "busy" };
  }
  const levelUps = await payLevelUps(account.userId, after.xp - DAILY_XP, after.xp);
  return {
    ok: true,
    coins: paid,
    bonus: paid - decision.coins,
    streak: decision.streak,
    best: decision.best,
    chest: decision.chest,
    streakLost: decision.streakLost,
    levelUps,
    after
  };
}

export function capacityOf(account: Account): number {
  return vaultCapacity(levelForXp(account.xp), account.vaultUpgrades);
}

export type MoveResult = { ok: true; moved: number; after: Account } | { ok: false; reason: "empty" | "full" | "busy" };

/** Wallet → vault, up to the vault's room. `requested` null = everything that fits. */
export async function deposit(account: Account, requested: number | null): Promise<MoveResult> {
  const capacity = capacityOf(account);
  const amount = depositable(requested ?? account.wallet, account.wallet, account.vault, capacity);
  if (amount <= 0) return { ok: false, reason: account.wallet <= 0 ? "empty" : "full" };
  const after = await change({ userId: account.userId, wallet: -amount, vault: amount, where: { vault: { $lte: capacity - amount } } });
  return after ? { ok: true, moved: amount, after } : { ok: false, reason: "busy" };
}

/** Vault → wallet. `requested` null = everything. */
export async function withdraw(account: Account, requested: number | null): Promise<MoveResult> {
  const amount = Math.min(requested ?? account.vault, account.vault);
  if (amount <= 0) return { ok: false, reason: "empty" };
  const after = await change({ userId: account.userId, wallet: amount, vault: -amount });
  return after ? { ok: true, moved: amount, after } : { ok: false, reason: "busy" };
}
