import { randomBytes } from "node:crypto";

/**
 * Randomness for the economy. Every rule takes an `Rng` (a function giving
 * a float in [0, 1)), so tests pass a seeded one and get the same rolls.
 */
export type Rng = () => number;

/** Live randomness: crypto-seeded, so rolls cannot be predicted from earlier ones. */
export const liveRng: Rng = () => randomBytes(4).readUInt32BE(0) / 2 ** 32;

/** Mulberry32: small, fast, good enough for games and tests. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit hash of a string, for seeds such as "userId|2026-12-17". */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Integer in [min, max], both included. */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** One entry, with chances proportional to `weight`. Entries with weight ≤ 0 never come up. */
export function pickWeighted<T>(rng: Rng, entries: ReadonlyArray<{ value: T; weight: number }>): T {
  const usable = entries.filter((e) => e.weight > 0);
  if (usable.length === 0) throw new Error("pickWeighted: nothing to pick");
  const total = usable.reduce((sum, e) => sum + e.weight, 0);
  let roll = rng() * total;
  for (const entry of usable) {
    roll -= entry.weight;
    if (roll < 0) return entry.value;
  }
  return usable[usable.length - 1].value;
}

/** A random id for games, duels and listings: short, url-safe, fits a custom id. */
export function newId(): string {
  return randomBytes(6).toString("hex");
}
