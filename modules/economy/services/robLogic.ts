import { randInt, type Rng } from "./rng";

/**
 * Pure /rob rules. Only the wallet can be robbed (the vault is safe), new
 * players and people robbed recently are protected, and a failed attempt
 * costs a fine that is burned. Robbing someone about as rich as you loses
 * coins on average: it pays only against wallets left full.
 */

export const ROB_COOLDOWN_MS = 2 * 3_600_000;
/** After a successful robbery the victim is safe for this long. */
export const ROB_SHIELD_MS = 6 * 3_600_000;
/** Accounts younger than this cannot be robbed. */
export const NEW_PLAYER_SHIELD_MS = 48 * 3_600_000;
/** Accounts younger than this cannot rob. */
export const NEW_ROBBER_WAIT_MS = 24 * 3_600_000;
/** Below this the target's wallet is not worth it, and the robber cannot cover a fine. */
export const ROB_MIN_WALLET = 250;
export const ROB_MAX_TAKE = 50_000;
export const ROB_MIN_FINE = 100;

export interface RobParty {
  wallet: number;
  /** When their economy account was made. */
  createdAt: number;
}

export type RobRefusal = "self" | "bot" | "cooldown" | "robberNew" | "robberPoor" | "targetNew" | "targetShield" | "targetPoor";

export function robRefusal(input: {
  robberId: string;
  targetId: string;
  targetIsBot: boolean;
  robber: RobParty;
  target: RobParty | null;
  robberReadyAt: number;
  targetShieldUntil: number;
  nowMs: number;
}): RobRefusal | null {
  if (input.robberId === input.targetId) return "self";
  if (input.targetIsBot) return "bot";
  if (input.robberReadyAt > input.nowMs) return "cooldown";
  if (input.nowMs - input.robber.createdAt < NEW_ROBBER_WAIT_MS) return "robberNew";
  if (input.robber.wallet < ROB_MIN_WALLET) return "robberPoor";
  if (!input.target || input.nowMs - input.target.createdAt < NEW_PLAYER_SHIELD_MS) return "targetNew";
  if (input.targetShieldUntil > input.nowMs) return "targetShield";
  if (input.target.wallet < ROB_MIN_WALLET) return "targetPoor";
  return null;
}

/**
 * Chance of success: 40%, less against a target far richer than the robber
 * (they can afford guards), more against one poorer. Between 25% and 50%.
 */
export function robChance(robberWallet: number, targetWallet: number): number {
  const ratio = Math.max(1, targetWallet) / Math.max(1, robberWallet);
  const chance = 0.4 - 0.05 * Math.log10(ratio);
  return Math.min(0.5, Math.max(0.25, chance));
}

export type RobOutcome = { success: true; amount: number } | { success: false; fine: number };

export function robOutcome(rng: Rng, robberWallet: number, targetWallet: number): RobOutcome {
  if (rng() < robChance(robberWallet, targetWallet)) {
    // 10–25% of the wallet, never more than twice what the robber carries.
    const share = randInt(rng, 10, 25) / 100;
    const amount = Math.floor(Math.min(targetWallet * share, robberWallet * 2, ROB_MAX_TAKE));
    return { success: true, amount: Math.max(1, amount) };
  }
  const share = randInt(rng, 15, 25) / 100;
  const fine = Math.min(robberWallet, Math.max(ROB_MIN_FINE, Math.floor(robberWallet * share)));
  return { success: false, fine };
}
