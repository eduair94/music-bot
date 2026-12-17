import { randInt, type Rng } from "./rng";

/**
 * Pure dice duel: each side rolls two dice, the higher total wins the pot
 * minus a small house cut (a coin sink); a tie is rolled again.
 */

export const DUEL_MIN_STAKE = 50;
export const DUEL_MAX_STAKE = 50_000;
export const DUEL_FEE_RATE = 0.05;
export const DUEL_TTL_MS = 2 * 60_000;
/** After this many ties in a row a coin decides (a fair end that never loops). */
const MAX_REROLLS = 20;

export type Side = "challenger" | "target";

export interface DuelRoll {
  challenger: [number, number];
  target: [number, number];
}

export interface DuelResult {
  /** Every roll in order; the last one decided it. */
  rolls: DuelRoll[];
  winner: Side;
}

const sum = (dice: [number, number]) => dice[0] + dice[1];

export function rollDuel(rng: Rng): DuelResult {
  const rolls: DuelRoll[] = [];
  for (let i = 0; i < MAX_REROLLS; i++) {
    const roll: DuelRoll = { challenger: [randInt(rng, 1, 6), randInt(rng, 1, 6)], target: [randInt(rng, 1, 6), randInt(rng, 1, 6)] };
    rolls.push(roll);
    const a = sum(roll.challenger);
    const b = sum(roll.target);
    if (a !== b) return { rolls, winner: a > b ? "challenger" : "target" };
  }
  return { rolls, winner: rng() < 0.5 ? "challenger" : "target" };
}

export function duelFee(stake: number): number {
  return Math.ceil(stake * 2 * DUEL_FEE_RATE);
}

/** What the winner receives: both stakes minus the house cut. */
export function duelPrize(stake: number): number {
  return stake * 2 - duelFee(stake);
}

export type DuelRefusal = "self" | "bot" | "low" | "high" | "funds";

export function duelRefusal(input: { challengerId: string; targetId: string; targetIsBot: boolean; stake: number; wallet: number }): DuelRefusal | null {
  if (input.challengerId === input.targetId) return "self";
  if (input.targetIsBot) return "bot";
  if (!Number.isInteger(input.stake) || input.stake < DUEL_MIN_STAKE) return "low";
  if (input.stake > DUEL_MAX_STAKE) return "high";
  if (input.wallet < input.stake) return "funds";
  return null;
}
