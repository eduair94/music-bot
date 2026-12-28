/**
 * The Pass: music tasks, badges, card skins, the weekly ranking and events.
 * Pure rules (no Discord, no database) shared by the bot (modules/rewards)
 * and the dashboard (/pass).
 *
 * - Tasks are the same for everyone, picked from the pools below by the date,
 *   so a server can do them together and nothing has to be stored but counters.
 * - Badges are read from facts that already exist (listening profile, streaks,
 *   servers brought…). A badge once stored is never taken away.
 * - A skin is art for the listening card and comes with a badge.
 * - Nothing here is sold, and nothing expires for good: events come back.
 */
import { isoWeekKey } from "./isoWeek";
import { hashSeed, seededRng } from "./seededRng";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// ── Tasks ─────────────────────────────────────────────────────────────────────

export const TASK_METRICS = ["listen", "together", "artists", "request", "days"] as const;
/**
 * listen: minutes heard. together: minutes heard with someone else in the
 * channel. artists: different artists heard. request: songs asked for that
 * started. days: different days with music.
 */
export type TaskMetric = (typeof TASK_METRICS)[number];

export type TaskPeriod = "daily" | "weekly" | "event";

export interface Task {
  /** Unique inside its period, stored once done. */
  id: string;
  period: TaskPeriod;
  metric: TaskMetric;
  target: number;
  /** Listening XP paid when done. */
  xp: number;
}

interface TaskTemplate {
  metric: TaskMetric;
  targets: readonly number[];
  xp: number;
}

/**
 * One is picked from each slot. The first slot is always within reach of a
 * short session; the last asks for company or a longer one.
 */
const DAILY_SLOTS: ReadonlyArray<readonly TaskTemplate[]> = [
  [{ metric: "listen", targets: [10, 15, 20], xp: 15 }],
  [
    { metric: "artists", targets: [3, 4, 5], xp: 20 },
    { metric: "request", targets: [2, 3, 4], xp: 20 }
  ],
  [{ metric: "together", targets: [10, 15, 20], xp: 25 }]
];

/** Every weekly task can be done alone. */
const WEEKLY_SLOTS: ReadonlyArray<readonly TaskTemplate[]> = [
  [{ metric: "days", targets: [3], xp: 60 }],
  [{ metric: "listen", targets: [90, 120, 150], xp: 80 }],
  [
    { metric: "artists", targets: [12, 15, 20], xp: 70 },
    { metric: "request", targets: [10, 12, 15], xp: 70 }
  ]
];

/** Tasks in a week: with all of them done it is a full week. */
export const WEEKLY_TASKS = WEEKLY_SLOTS.length;

export function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Row keys of the day and the week `nowMs` falls in: "d2026-12-28", "w2026-W53". */
export function periodKeyOf(period: "daily" | "weekly", nowMs: number): string {
  return period === "daily" ? `d${utcDayKey(nowMs)}` : `w${isoWeekKey(new Date(nowMs))}`;
}

/** When the period's tasks change: next UTC midnight, or next Monday 00:00 UTC. */
export function periodEndOf(period: "daily" | "weekly", nowMs: number): number {
  const day = Date.parse(`${utcDayKey(nowMs)}T00:00:00Z`);
  if (period === "daily") return day + DAY_MS;
  return day + (7 - ((new Date(day).getUTCDay() + 6) % 7)) * DAY_MS;
}

/** The period's three tasks, the same for everyone. */
export function tasksFor(period: "daily" | "weekly", nowMs: number): Task[] {
  const rng = seededRng(hashSeed(`rewards|${periodKeyOf(period, nowMs)}`));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)];
  return (period === "daily" ? DAILY_SLOTS : WEEKLY_SLOTS).map((slot) => {
    const template = pick(slot);
    const target = pick(template.targets);
    return { id: template.metric, period, metric: template.metric, target, xp: template.xp };
  });
}

// ── Progress ──────────────────────────────────────────────────────────────────

/** Counters of one person in one period (collection rewardprogress). */
export interface PeriodProgress {
  listen: number;
  together: number;
  request: number;
  artists: readonly string[];
  days: readonly string[];
  /** Ids of the tasks done. */
  done: readonly string[];
}

export const NO_PROGRESS: PeriodProgress = { listen: 0, together: 0, request: 0, artists: [], days: [], done: [] };

export function metricValue(progress: Partial<PeriodProgress> | null | undefined, metric: TaskMetric): number {
  if (metric === "artists" || metric === "days") return progress?.[metric]?.length ?? 0;
  return progress?.[metric] ?? 0;
}

export interface TaskState extends Task {
  /** Never above the target. */
  value: number;
  done: boolean;
}

export function taskStates(tasks: readonly Task[], progress: Partial<PeriodProgress> | null | undefined): TaskState[] {
  return tasks.map((task) => {
    const done = progress?.done?.includes(task.id) ?? false;
    const value = metricValue(progress, task.metric);
    return { ...task, done, value: done ? task.target : Math.min(task.target, value) };
  });
}

/** Tasks whose target is reached and that are not stored as done yet. */
export function newlyDone(tasks: readonly Task[], progress: Partial<PeriodProgress> | null | undefined): Task[] {
  return tasks.filter((task) => !progress?.done?.includes(task.id) && metricValue(progress, task.metric) >= task.target);
}

// ── Events ────────────────────────────────────────────────────────────────────

export type EventKind = "encore" | "weekend";

export interface RewardEvent {
  kind: EventKind;
  /** Its counters' row key: "e:encore-2026". */
  key: string;
  startsAt: number;
  endsAt: number;
  task: Task;
  badge: BadgeId;
}

const EVENT_TASKS: Record<EventKind, { metric: TaskMetric; target: number; xp: number; badge: BadgeId }> = {
  encore: { metric: "listen", target: 60, xp: 100, badge: "encore" },
  weekend: { metric: "together", target: 45, xp: 80, badge: "weekend" }
};

function eventOf(kind: EventKind, name: string, startsAt: number, endsAt: number): RewardEvent {
  const { metric, target, xp, badge } = EVENT_TASKS[kind];
  return { kind, key: `e:${name}`, startsAt, endsAt, badge, task: { id: metric, period: "event", metric, target, xp } };
}

/** New Year's Encore: noon UTC on 30 December to noon on 4 January, every year. */
function encoreOf(year: number): RewardEvent {
  return eventOf("encore", `encore-${year}`, Date.UTC(year, 11, 30, 12), Date.UTC(year + 1, 0, 4, 12));
}

/** Festival weekend: the first Friday of each month, noon UTC, to Monday noon (covers the weekend in every time zone). */
function weekendOf(year: number, month: number): RewardEvent {
  const first = new Date(Date.UTC(year, month, 1, 12));
  const startsAt = first.getTime() + ((5 - first.getUTCDay() + 7) % 7) * DAY_MS;
  return eventOf("weekend", `weekend-${new Date(startsAt).toISOString().slice(0, 7)}`, startsAt, startsAt + 72 * HOUR_MS);
}

/** Every event around `nowMs`, in order. A weekend that would run into the Encore gives way to it. */
function eventsAround(nowMs: number): RewardEvent[] {
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const encores = [year - 1, year].map(encoreOf);
  const weekends = [-1, 0, 1, 2]
    .map((offset) => weekendOf(year, now.getUTCMonth() + offset))
    .filter((w) => !encores.some((e) => w.startsAt < e.endsAt && e.startsAt < w.endsAt));
  return [...encores, ...weekends].sort((a, b) => a.startsAt - b.startsAt);
}

export function activeEvent(nowMs: number): RewardEvent | null {
  return eventsAround(nowMs).find((e) => e.startsAt <= nowMs && nowMs < e.endsAt) ?? null;
}

export function nextEvent(nowMs: number): RewardEvent {
  return eventsAround(nowMs).find((e) => e.startsAt > nowMs)!;
}

// ── Badges ────────────────────────────────────────────────────────────────────

/** What badges are read from. */
export interface BadgeFacts {
  /** Tasks done, all time. */
  tasks: number;
  /** Weeks with every weekly task done. */
  fullWeeks: number;
  bestStreak: number;
  minutes: number;
  together: number;
  requests: number;
  artists: number;
  /** Top-3 finishes in a server's week. */
  podiums: number;
  /** Servers brought with the personal invite link where other people listen and that still have the bot. */
  referrals: number;
  /** Problems reported or ideas sent that the team marked as done. */
  reports: number;
  /** Listening since before EARLY_UNTIL (1 or 0). */
  early: number;
  encore: number;
  weekend: number;
}

export type BadgeFact = keyof BadgeFacts;

/** People who first listened before this day get "Early Crowd". */
export const EARLY_UNTIL = "2027-02-01";

export const BADGE_IDS = [
  "doors_open",
  "streak_3",
  "streak_7",
  "streak_30",
  "hours_10",
  "hours_50",
  "hours_200",
  "requests_50",
  "requests_250",
  "artists_25",
  "artists_100",
  "together_300",
  "full_week",
  "podium",
  "promoter_1",
  "promoter_5",
  "soundcheck",
  "early",
  "encore",
  "weekend"
] as const;
export type BadgeId = (typeof BADGE_IDS)[number];

export interface Badge {
  id: BadgeId;
  fact: BadgeFact;
  target: number;
}

const BADGE_RULES: Record<BadgeId, [BadgeFact, number]> = {
  doors_open: ["tasks", 1],
  streak_3: ["bestStreak", 3],
  streak_7: ["bestStreak", 7],
  streak_30: ["bestStreak", 30],
  hours_10: ["minutes", 600],
  hours_50: ["minutes", 3_000],
  hours_200: ["minutes", 12_000],
  requests_50: ["requests", 50],
  requests_250: ["requests", 250],
  artists_25: ["artists", 25],
  artists_100: ["artists", 100],
  together_300: ["together", 300],
  full_week: ["fullWeeks", 1],
  podium: ["podiums", 1],
  promoter_1: ["referrals", 1],
  promoter_5: ["referrals", 5],
  soundcheck: ["reports", 1],
  early: ["early", 1],
  encore: ["encore", 1],
  weekend: ["weekend", 1]
};

/** Every badge, in the order collections show them. */
export const BADGES: readonly Badge[] = BADGE_IDS.map((id) => ({ id, fact: BADGE_RULES[id][0], target: BADGE_RULES[id][1] }));

export function isBadgeId(value: unknown): value is BadgeId {
  return typeof value === "string" && (BADGE_IDS as readonly string[]).includes(value);
}

/** Badges the facts earn that are not in `owned` yet. */
export function newBadges(facts: BadgeFacts, owned: readonly string[]): BadgeId[] {
  return BADGES.filter((b) => !owned.includes(b.id) && facts[b.fact] >= b.target).map((b) => b.id);
}

export interface BadgeState extends Badge {
  owned: boolean;
  /** Never above the target. */
  value: number;
}

export function badgeStates(facts: BadgeFacts, owned: readonly string[]): BadgeState[] {
  return BADGES.map((b) => {
    const has = owned.includes(b.id);
    return { ...b, owned: has, value: has ? b.target : Math.min(b.target, facts[b.fact]) };
  });
}

/** Progress in the unit the badge is described in: listening counts in minutes, but its badges say hours. */
export function shownProgress(badge: Pick<BadgeState, "fact" | "value" | "target">): { value: number; target: number } {
  const unit = badge.fact === "minutes" || badge.fact === "together" ? 60 : 1;
  return { value: Math.floor(badge.value / unit), target: badge.target / unit };
}

/** The missing badge the person is closest to, among those already started. */
export function closestBadge(states: readonly BadgeState[]): BadgeState | null {
  const started = states.filter((b) => !b.owned && b.value > 0);
  return started.sort((a, b) => b.value / b.target - a.value / a.target)[0] ?? null;
}

// ── Skins ─────────────────────────────────────────────────────────────────────

/** Art for the listening card; each one comes with a badge. */
export const SKIN_BADGES = {
  booth: "doors_open",
  radio: "streak_7",
  crates: "artists_25",
  rooftop: "full_week",
  tourbus: "promoter_1",
  fireworks: "encore",
  campground: "weekend"
} as const satisfies Record<string, BadgeId>;

export type SkinId = keyof typeof SKIN_BADGES;
export const SKIN_IDS = Object.keys(SKIN_BADGES) as SkinId[];

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SKIN_BADGES, value);
}

export function skinUnlocked(skin: SkinId, owned: readonly string[]): boolean {
  return owned.includes(SKIN_BADGES[skin]);
}

export function skinOfBadge(badge: BadgeId): SkinId | null {
  return SKIN_IDS.find((skin) => SKIN_BADGES[skin] === badge) ?? null;
}

// ── Servers brought ───────────────────────────────────────────────────────────

/**
 * A server someone brought counts once this many OTHER people have listened
 * there for this long. Its size says nothing: an empty server filled with bots
 * has members too. Each person counts for one server only: two spare accounts
 * must not make every server count.
 */
export const REFERRAL_LISTENERS = 2;
export const REFERRAL_LISTEN_MINUTES = 10;

// ── Weekly ranking ────────────────────────────────────────────────────────────

/** Minutes per day that count for the ranking (the listening XP cap): no 24/7 AFK farming. */
export const RANKED_MINUTES_PER_DAY = 240;
/** A server's week has a podium only with this many people on it. */
export const PODIUM_MIN_PEOPLE = 3;
/** Points a person needs to be one of them (and to win): as many as an hour of listening gives (tasks add some), not a peek. */
export const PODIUM_MIN_POINTS = 60;
export const PODIUM_PLACES = 3;

export function earnsPodium(rank: number, people: number): boolean {
  return rank <= PODIUM_PLACES && people >= PODIUM_MIN_PEOPLE;
}
