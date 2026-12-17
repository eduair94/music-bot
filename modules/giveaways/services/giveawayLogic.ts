import { randomInt } from "node:crypto";

/**
 * The rules of a giveaway (services/giveaways.ts), free of Discord and Mongo
 * so they are tested on their own: how long it may run, who may enter, how
 * many entries each entrant gets and how winners are drawn.
 */

export const MIN_DURATION_MS = 60_000;
export const MAX_DURATION_MS = 30 * 24 * 3_600_000;
export const MAX_WINNERS = 20;
export const MAX_PRIZE_LENGTH = 200;
export const MAX_BOOSTER_BONUS = 10;
export const MAX_ACCOUNT_AGE_DAYS = 3650;
/** A draw re-picks members who left the server or lost the required role, this many times at most. */
export const MAX_DRAW_ROUNDS = 3;

const DAY_MS = 86_400_000;

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: DAY_MS,
  day: DAY_MS,
  days: DAY_MS,
  w: 7 * DAY_MS,
  week: 7 * DAY_MS,
  weeks: 7 * DAY_MS
};

/**
 * "30m", "2h", "1d12h", "1 day 6 hours", "1.5h" → milliseconds. A bare number
 * is minutes. Null when it can't be read or falls outside 1 minute to 30 days.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return withinLimits(Number(text) * 60_000);
  let total = 0;
  let consumed = "";
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)\s*,?\s*/g)) {
    const unit = UNIT_MS[match[2]];
    if (!unit) return null;
    total += Number(match[1]) * unit;
    consumed += match[0];
  }
  // Anything the pattern skipped ("2h then", "abc") makes the whole input unreadable.
  if (consumed.length !== text.length) return null;
  return withinLimits(Math.round(total));
}

function withinLimits(ms: number): number | null {
  return Number.isFinite(ms) && ms >= MIN_DURATION_MS && ms <= MAX_DURATION_MS ? ms : null;
}

export type EntryRefusal = "bot" | "role" | "accountAge";

export interface EntrantFacts {
  isBot: boolean;
  roleIds: readonly string[];
  /** When their Discord account was made (ms since epoch; from the user id). */
  accountCreatedAt: number;
}

export interface EntryRules {
  requiredRoleId: string | null;
  minAccountAgeDays: number;
}

/** Why a member may not enter, or null when they may. */
export function entryRefusal(entrant: EntrantFacts, rules: EntryRules, now: number): EntryRefusal | null {
  if (entrant.isBot) return "bot";
  if (rules.requiredRoleId && !entrant.roleIds.includes(rules.requiredRoleId)) return "role";
  if (rules.minAccountAgeDays > 0 && accountAgeDays(entrant.accountCreatedAt, now) < rules.minAccountAgeDays) return "accountAge";
  return null;
}

/** Whole days since the account was made. */
export function accountAgeDays(createdAt: number, now: number): number {
  return Math.max(0, Math.floor((now - createdAt) / DAY_MS));
}

/** Entries a member gets: one, plus the bonus when they boost the server. */
export function entriesFor(isBooster: boolean, boosterBonus: number): number {
  const bonus = Math.min(MAX_BOOSTER_BONUS, Math.max(0, Math.floor(boosterBonus)));
  return 1 + (isBooster ? bonus : 0);
}

export interface WeightedEntrant {
  userId: string;
  entries: number;
}

/** `randomInt(max)`: a uniform integer in [0, max). Defaults to the crypto one. */
export type RandomInt = (max: number) => number;

/**
 * Draw up to `count` different winners, each with odds proportional to their
 * entries, skipping anyone in `exclude` (earlier winners, members who left).
 * Uses crypto randomness: nobody can predict or replay a draw. Fewer than
 * `count` when there aren't enough entrants.
 */
export function pickWinners(
  entrants: readonly WeightedEntrant[],
  count: number,
  exclude: ReadonlySet<string> = new Set(),
  random: RandomInt = randomInt
): string[] {
  const seen = new Set<string>();
  const pool = entrants.filter((e) => {
    if (e.entries <= 0 || exclude.has(e.userId) || seen.has(e.userId)) return false;
    seen.add(e.userId);
    return true;
  });
  const winners: string[] = [];
  while (winners.length < count && pool.length > 0) {
    const total = pool.reduce((sum, e) => sum + e.entries, 0);
    let ticket = random(total);
    let index = 0;
    while (ticket >= pool[index].entries) {
      ticket -= pool[index].entries;
      index++;
    }
    winners.push(pool[index].userId);
    pool.splice(index, 1);
  }
  return winners;
}

/**
 * How a giveaway is named in /giveaway end, reroll and delete: its id from
 * the autocomplete, or the card's message id or link pasted by hand.
 */
export type GiveawayRef = { kind: "id"; id: string } | { kind: "message"; messageId: string };

export function parseGiveawayRef(input: string): GiveawayRef | null {
  const text = input.trim();
  if (/^[a-f\d]{24}$/i.test(text)) return { kind: "id", id: text.toLowerCase() };
  if (/^\d{17,20}$/.test(text)) return { kind: "message", messageId: text };
  const link = /discord(?:app)?\.com\/channels\/\d+\/\d+\/(\d{17,20})/.exec(text);
  return link ? { kind: "message", messageId: link[1] } : null;
}
