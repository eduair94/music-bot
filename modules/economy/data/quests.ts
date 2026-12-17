/**
 * Daily and weekly quest templates. Each person gets three of each, picked
 * from these by a seed of their id and the period (services/questLogic.ts),
 * so quests need no storage: only the counters do. One of each set is
 * always about listening with Bypass.
 */

export const QUEST_METRICS = [
  "fish",
  "hunt",
  "mine",
  "craft",
  "sell",
  "earn",
  "listen",
  "request",
  "blackjack",
  "duel"
] as const;
export type QuestMetric = (typeof QUEST_METRICS)[number];

/** Metrics fed by the music side (listening minutes, songs requested). */
export const LISTENING_METRICS: readonly QuestMetric[] = ["listen", "request"];

export type QuestPeriod = "daily" | "weekly";

export interface QuestTemplate {
  metric: QuestMetric;
  /** One of these is picked. */
  targets: readonly number[];
  /** Coins per unit of target, before rounding. */
  coinsPerUnit: number;
  /** Economy XP per unit of target. */
  xpPerUnit: number;
}

export const QUEST_TEMPLATES: Record<QuestPeriod, readonly QuestTemplate[]> = {
  daily: [
    { metric: "fish", targets: [5, 8, 10], coinsPerUnit: 30, xpPerUnit: 3 },
    { metric: "hunt", targets: [5, 8, 10], coinsPerUnit: 30, xpPerUnit: 3 },
    { metric: "mine", targets: [5, 8, 10], coinsPerUnit: 30, xpPerUnit: 3 },
    { metric: "craft", targets: [1, 2], coinsPerUnit: 200, xpPerUnit: 15 },
    { metric: "sell", targets: [10, 20], coinsPerUnit: 12, xpPerUnit: 1 },
    { metric: "earn", targets: [1_000, 2_000], coinsPerUnit: 0.2, xpPerUnit: 0.02 },
    { metric: "blackjack", targets: [3, 5], coinsPerUnit: 50, xpPerUnit: 4 },
    { metric: "listen", targets: [15, 30, 45], coinsPerUnit: 12, xpPerUnit: 1 },
    { metric: "request", targets: [3, 5], coinsPerUnit: 60, xpPerUnit: 5 }
  ],
  weekly: [
    { metric: "fish", targets: [40, 60], coinsPerUnit: 35, xpPerUnit: 3 },
    { metric: "hunt", targets: [40, 60], coinsPerUnit: 35, xpPerUnit: 3 },
    { metric: "mine", targets: [40, 60], coinsPerUnit: 35, xpPerUnit: 3 },
    { metric: "craft", targets: [4, 6], coinsPerUnit: 300, xpPerUnit: 20 },
    { metric: "earn", targets: [10_000, 15_000], coinsPerUnit: 0.25, xpPerUnit: 0.02 },
    { metric: "duel", targets: [3, 5], coinsPerUnit: 250, xpPerUnit: 15 },
    { metric: "listen", targets: [180, 300], coinsPerUnit: 14, xpPerUnit: 1 },
    { metric: "request", targets: [20, 30], coinsPerUnit: 70, xpPerUnit: 5 }
  ]
};

export const QUESTS_PER_PERIOD = 3;

/** Finishing every quest of the period adds chests. */
export const ALL_DONE_CHESTS: Record<QuestPeriod, number> = { daily: 1, weekly: 3 };
