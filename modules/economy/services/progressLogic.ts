/**
 * Pure progression rules: economy levels, the vault's size, the daily
 * reward and its streak, and the Premium bonus.
 */

const DAY_MS = 86_400_000;

// ------------------------------------------------------------------ levels

/** Total XP that reaches `level` (level 1 = 0 XP, 2 = 100, 3 = 300, 10 = 4,500). */
export function xpForLevel(level: number): number {
  return 50 * level * (level - 1);
}

export function levelForXp(xp: number): number {
  // Solve 50 L (L - 1) <= xp for the largest whole L.
  const level = Math.floor((1 + Math.sqrt(1 + (4 * Math.max(0, xp)) / 50)) / 2);
  return Math.max(1, level);
}

export interface LevelProgress {
  level: number;
  /** XP into the current level. */
  into: number;
  /** XP the current level spans. */
  span: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = levelForXp(xp);
  const start = xpForLevel(level);
  return { level, into: xp - start, span: xpForLevel(level + 1) - start };
}

/** Coins for reaching `level`. */
export function levelReward(level: number): number {
  return 100 * level;
}

/** Levels crossed between two XP totals (each pays its reward once). */
export function levelsCrossed(xpBefore: number, xpAfter: number): number[] {
  const from = levelForXp(xpBefore);
  const to = levelForXp(xpAfter);
  const out: number[] = [];
  for (let level = from + 1; level <= to; level++) out.push(level);
  return out;
}

// ------------------------------------------------------------------- vault

export const VAULT_BASE = 10_000;
export const VAULT_PER_LEVEL = 5_000;
export const VAULT_PER_UPGRADE = 10_000;

/** Coins the vault holds: grows with level and with expansions bought in the shop. */
export function vaultCapacity(level: number, upgrades: number): number {
  return VAULT_BASE + VAULT_PER_LEVEL * (Math.max(1, level) - 1) + VAULT_PER_UPGRADE * Math.max(0, upgrades);
}

/** Price of the next vault expansion: 2,500, then 60% more each time, in steps of 50. */
export function vaultUpgradePrice(upgrades: number): number {
  return Math.round((2_500 * 1.6 ** Math.max(0, upgrades)) / 50) * 50;
}

/** How much of `requested` may go into the vault now. */
export function depositable(requested: number, wallet: number, vault: number, capacity: number): number {
  return Math.max(0, Math.min(requested, wallet, capacity - vault));
}

// ------------------------------------------------------------------- daily

export const DAILY_BASE = 300;
export const DAILY_STREAK_STEP = 30;
/** The streak bonus stops growing after this many days. */
export const DAILY_STREAK_CAP = 20;
export const DAILY_XP = 20;
/** Every 7th day in a row adds a chest. */
export const DAILY_CHEST_EVERY = 7;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function previousDay(day: string): string {
  return utcDay(Date.parse(`${day}T00:00:00Z`) - DAY_MS);
}

/** Start of the next UTC day: when the next daily opens. */
export function nextDayStart(ms: number): number {
  return Date.parse(`${utcDay(ms)}T00:00:00Z`) + DAY_MS;
}

export interface DailyState {
  lastDay: string | null;
  streak: number;
  best: number;
}

export type DailyDecision =
  | { ok: false; nextAt: number }
  | { ok: true; streak: number; best: number; coins: number; chest: boolean; streakLost: boolean };

/**
 * Today's daily: once per UTC day. Claiming the day after the last claim
 * keeps the streak; skipping a day starts it again at 1.
 */
export function dailyDecision(state: DailyState, nowMs: number): DailyDecision {
  const today = utcDay(nowMs);
  if (state.lastDay === today) return { ok: false, nextAt: nextDayStart(nowMs) };
  const continues = state.lastDay !== null && state.lastDay === previousDay(today);
  const streak = continues ? state.streak + 1 : 1;
  return {
    ok: true,
    streak,
    best: Math.max(state.best, streak),
    coins: DAILY_BASE + DAILY_STREAK_STEP * Math.min(streak - 1, DAILY_STREAK_CAP),
    chest: streak % DAILY_CHEST_EVERY === 0,
    streakLost: state.lastDay !== null && !continues && state.streak > 1
  };
}

// ----------------------------------------------------------------- premium

/** Premium (Patreon, a premium server or a private bot) adds a quarter to the daily and quest rewards. */
export const PREMIUM_MULTIPLIER = 1.25;

export function rewardMultiplier(premium: boolean): number {
  return premium ? PREMIUM_MULTIPLIER : 1;
}

export function withMultiplier(amount: number, multiplier: number): number {
  return Math.floor(amount * multiplier);
}

// --------------------------------------------------------------- cooldowns

/** Milliseconds left before `readyAt`, 0 when ready. */
export function cooldownLeft(readyAt: Date | number | null | undefined, nowMs: number): number {
  if (!readyAt) return 0;
  const at = typeof readyAt === "number" ? readyAt : readyAt.getTime();
  return Math.max(0, at - nowMs);
}
