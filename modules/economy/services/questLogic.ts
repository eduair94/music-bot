import { isoWeekKey } from "../../../utils/weekly";
import {
  ALL_DONE_CHESTS,
  LISTENING_METRICS,
  QUEST_TEMPLATES,
  type QuestMetric,
  type QuestPeriod,
  QUESTS_PER_PERIOD,
  type QuestTemplate
} from "../data/quests";
import { hashSeed, type Rng, seededRng } from "./rng";
import { utcDay } from "./progressLogic";

/**
 * Pure quest rules. A person's quests for a period are derived from their
 * id and the period key, so they need no storage and are the same on every
 * bot. Progress is a counter per metric and period on the account
 * (`quests.<periodKey>.<metric>`), only ever incremented; a claim is
 * recorded once as "<periodKey>:<index>".
 */

export interface Quest {
  /** "d2026-12-17:0" — period key and position; also the claim id. */
  id: string;
  period: QuestPeriod;
  periodKey: string;
  metric: QuestMetric;
  target: number;
  coins: number;
  xp: number;
}

export interface PeriodKeys {
  daily: string;
  weekly: string;
}

/** Counter keys of the periods `nowMs` falls in: "d2026-12-17" and "w2026-W51". */
export function periodKeys(nowMs: number): PeriodKeys {
  return { daily: `d${utcDay(nowMs)}`, weekly: `w${isoWeekKey(new Date(nowMs))}` };
}

/** When the period's quests change: next UTC midnight, or next Monday 00:00 UTC. */
export function periodEnd(period: QuestPeriod, nowMs: number): number {
  const day = Date.parse(`${utcDay(nowMs)}T00:00:00Z`);
  if (period === "daily") return day + 86_400_000;
  const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday = 0
  return day + (7 - weekday) * 86_400_000;
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function questFrom(template: QuestTemplate, period: QuestPeriod, periodKey: string, index: number, rng: Rng): Quest {
  const target = pick(rng, template.targets);
  // Round coins to 10 so cards read cleanly.
  return {
    id: `${periodKey}:${index}`,
    period,
    periodKey,
    metric: template.metric,
    target,
    coins: Math.max(10, Math.round((template.coinsPerUnit * target) / 10) * 10),
    xp: Math.max(1, Math.round(template.xpPerUnit * target))
  };
}

/** The three quests of a period: one about listening with Bypass, two others, all different. */
export function questsFor(userId: string, period: QuestPeriod, nowMs: number): Quest[] {
  const periodKey = periodKeys(nowMs)[period];
  const rng = seededRng(hashSeed(`${userId}|${periodKey}`));
  const templates = QUEST_TEMPLATES[period];
  const listening = templates.filter((t) => LISTENING_METRICS.includes(t.metric));
  const others = templates.filter((t) => !LISTENING_METRICS.includes(t.metric));

  const chosen: QuestTemplate[] = [pick(rng, listening)];
  const pool = [...others];
  while (chosen.length < QUESTS_PER_PERIOD && pool.length) {
    chosen.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  }
  // Listening first reads oddly on a card; keep a stable, mixed order instead.
  const order = chosen.map((template) => ({ template, key: rng() })).sort((a, b) => a.key - b.key);
  return order.map(({ template }, index) => questFrom(template, period, periodKey, index, rng));
}

/** Counters of one period: metric → amount. */
export type PeriodCounters = Partial<Record<QuestMetric, number>>;
/** All counters on the account: periodKey → counters. */
export type QuestCounters = Record<string, PeriodCounters | undefined>;

export interface QuestStatus {
  quest: Quest;
  progress: number;
  done: boolean;
  claimed: boolean;
}

export function questStatus(quest: Quest, counters: QuestCounters, claims: readonly string[]): QuestStatus {
  const progress = Math.min(quest.target, Math.floor(counters[quest.periodKey]?.[quest.metric] ?? 0));
  return { quest, progress, done: progress >= quest.target, claimed: claims.includes(quest.id) };
}

/** Claim id of the "all quests of the period done" bonus. */
export function allDoneClaimId(periodKey: string): string {
  return `${periodKey}:all`;
}

export interface ClaimPlan {
  /** Claim ids to record. */
  ids: string[];
  coins: number;
  xp: number;
  chests: number;
}

/**
 * Everything ready to claim across the given statuses (both periods): done
 * and unclaimed quests, plus each period's all-done bonus once.
 */
export function claimPlan(statuses: QuestStatus[], claims: readonly string[]): ClaimPlan {
  const plan: ClaimPlan = { ids: [], coins: 0, xp: 0, chests: 0 };
  for (const status of statuses) {
    if (!status.done || status.claimed) continue;
    plan.ids.push(status.quest.id);
    plan.coins += status.quest.coins;
    plan.xp += status.quest.xp;
  }
  const byPeriod = new Map<string, QuestStatus[]>();
  for (const status of statuses) byPeriod.set(status.quest.periodKey, [...(byPeriod.get(status.quest.periodKey) ?? []), status]);
  for (const [periodKey, list] of byPeriod) {
    const bonusId = allDoneClaimId(periodKey);
    if (list.length && list.every((s) => s.done) && !claims.includes(bonusId)) {
      plan.ids.push(bonusId);
      plan.chests += ALL_DONE_CHESTS[list[0].quest.period];
    }
  }
  return plan;
}

/** Counter keys to `$inc` for one metric now: both current periods. */
export function questIncrements(metric: QuestMetric, amount: number, nowMs: number): Record<string, number> {
  if (amount <= 0) return {};
  const keys = periodKeys(nowMs);
  return { [`quests.${keys.daily}.${metric}`]: amount, [`quests.${keys.weekly}.${metric}`]: amount };
}

/** Period keys on the account that no current quest reads, to drop. */
export function stalePeriodKeys(counters: QuestCounters, nowMs: number): string[] {
  const keys = periodKeys(nowMs);
  return Object.keys(counters).filter((key) => key !== keys.daily && key !== keys.weekly);
}

/** Claims older than the current periods, to drop. */
export function staleClaims(claims: readonly string[], nowMs: number): string[] {
  const keys = periodKeys(nowMs);
  return claims.filter((id) => !id.startsWith(`${keys.daily}:`) && !id.startsWith(`${keys.weekly}:`));
}
