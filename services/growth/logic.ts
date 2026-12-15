/**
 * Pure growth rules for the bot (no I/O): attribution candidates, activation
 * buckets, referral reward limits, share-nudge, activation-nudge, return-nudge and day-3 check-in
 * eligibility. Unit tested in tests/unit/growthBot.test.ts, growthActivation.test.ts,
 * growthReturnNudge.test.ts and growthCheckin.test.ts.
 */
import { type InviteClick, pickAttribution, REDIRECT_ATTRIBUTION_WAIT_MS } from "../../shared/growth";

/** Ref of servers that were already in the bot when tracking started. */
export const PRE_TRACKING_REF = "pre-tracking";

/**
 * `promise`, or `fallback` when it rejects or takes longer than `ms`. Growth
 * bookkeeping must never stall a Discord or player event on a slow Redis/Mongo.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  try {
    return await Promise.race([promise.catch(() => fallback), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Every click a join could have come from, best first (newest unclaimed
 * click inside the window). The caller claims them in order with SET NX:
 * the first one no other join took wins.
 */
export function attributionCandidates(clicks: InviteClick[], joinTs: number, instance = 1, max = 20, guildId?: string): InviteClick[] {
  const out: InviteClick[] = [];
  const taken = new Set<string>();
  while (out.length < max) {
    const { click } = pickAttribution(clicks, joinTs, taken, instance, guildId);
    if (!click) break;
    out.push(click);
    taken.add(click.id);
  }
  return out;
}

/**
 * How long a join seen at `now` should wait before reading clicks: until
 * REDIRECT_ATTRIBUTION_WAIT_MS after the join, so an OAuth redirect click
 * (which arrives after GuildCreate) is there. 0 for old joins (restart backfill).
 */
export function attributionDelayMs(joinTs: number, now: number): number {
  return Math.max(0, Math.min(REDIRECT_ATTRIBUTION_WAIT_MS, joinTs + REDIRECT_ATTRIBUTION_WAIT_MS - now));
}

/** JSON InviteClicks from the Redis list; unreadable entries are skipped. */
export function parseClicks(raw: string[]): InviteClick[] {
  const out: InviteClick[] = [];
  for (const entry of raw) {
    try {
      const click = JSON.parse(entry) as InviteClick;
      if (click && typeof click.id === "string" && typeof click.ts === "number" && typeof click.ref === "string") out.push(click);
    } catch {
      /* skip */
    }
  }
  return out;
}

export type FirstPlayBucket = "<1h" | "1-24h" | "1-7d" | "7d+";

/** Time from join to first song, bucketed for GA (never exact). */
export function hoursToFirstPlayBucket(ms: number): FirstPlayBucket {
  const hours = ms / 3_600_000;
  if (!(hours >= 1)) return "<1h";
  if (hours < 24) return "1-24h";
  if (hours < 24 * 7) return "1-7d";
  return "7d+";
}

/** Whole days between join and now (0 for anything under a day or clock skew). */
export function daysInstalled(joinedAt: Date | number | undefined, now = Date.now()): number {
  const t = joinedAt instanceof Date ? joinedAt.getTime() : Number(joinedAt);
  if (!Number.isFinite(t) || t <= 0) return 0;
  return Math.max(0, Math.floor((now - t) / 86_400_000));
}

// ── Referrals ───────────────────────────────────────────────────────────────

/** A referred server must have at least this many members to earn a reward. */
export const REFERRAL_MIN_MEMBERS = 3;
/** Rewards per referrer per rolling window. */
export const REFERRAL_MAX_REWARDS = 5;
export const REFERRAL_WINDOW_MS = 7 * 86_400_000;
/** Vote "site" recorded for a referral reward (services/votes.ts). */
export const REFERRAL_VOTE_SITE = "referral";

/** Personal referral code for a Discord user, as `/invite` puts it in the link. */
export function referralRef(userId: string): string {
  return `u-${userId}`;
}

/** The referrer's Discord id from a `u-<id>` ref, or null. */
export function referrerIdFromRef(ref: string | undefined | null): string | null {
  const match = /^u-(\d{15,22})$/.exec(ref ?? "");
  return match ? match[1] : null;
}

export type ReferralDecision =
  | { reward: true; referrerId: string }
  | { reward: false; reason: "not-referral" | "backfilled" | "small-server" | "already-rewarded" | "weekly-limit" };

/**
 * Whether a server's first song earns its referrer vote perks: one reward
 * per referred server, only for servers with REFERRAL_MIN_MEMBERS+ members,
 * at most REFERRAL_MAX_REWARDS per referrer in REFERRAL_WINDOW_MS.
 */
export function referralRewardDecision(p: {
  ref: string;
  memberCount: number;
  alreadyRewarded: boolean;
  rewardsInWindow: number;
  backfilled?: boolean;
}): ReferralDecision {
  const referrerId = referrerIdFromRef(p.ref);
  if (!referrerId) return { reward: false, reason: "not-referral" };
  if (p.backfilled) return { reward: false, reason: "backfilled" };
  if (p.alreadyRewarded) return { reward: false, reason: "already-rewarded" };
  if (!(p.memberCount >= REFERRAL_MIN_MEMBERS)) return { reward: false, reason: "small-server" };
  if (p.rewardsInWindow >= REFERRAL_MAX_REWARDS) return { reward: false, reason: "weekly-limit" };
  return { reward: true, referrerId };
}

// ── Share nudge ─────────────────────────────────────────────────────────────

/** Songs a session must have played before the end-of-queue nudge appears. */
export const NUDGE_MIN_TRACKS = 5;
/** One nudge per server per this many seconds, across every Bypass instance. */
export const NUDGE_COOLDOWN_S = 14 * 86400;
/** The nudge deletes itself after this long. */
export const NUDGE_TTL_MS = 10 * 60 * 1000;
export const nudgeKey = (guildId: string) => `growth:nudge:${guildId}`;

/** Local checks before spending the server's 14-day nudge slot. */
export function nudgeEligible(p: { linked: boolean; tracksPlayed: number; guessGame?: boolean; announceDisabled?: boolean }): boolean {
  if (p.linked || p.guessGame || p.announceDisabled) return false;
  return p.tracksPlayed >= NUDGE_MIN_TRACKS;
}

// ── Activation nudge ────────────────────────────────────────────────────────

/** A server gets the "still quiet?" reminder this long after joining without a song… */
export const ACTIVATION_NUDGE_MIN_AGE_MS = 24 * 3_600_000;
/** …and no later than this (older quiet servers are left alone). */
export const ACTIVATION_NUDGE_MAX_AGE_MS = 72 * 3_600_000;

/** Join-date range the hourly sweep looks at. */
export function activationNudgeWindow(now: number): { joinedAfter: Date; joinedBefore: Date } {
  return { joinedAfter: new Date(now - ACTIVATION_NUDGE_MAX_AGE_MS), joinedBefore: new Date(now - ACTIVATION_NUDGE_MIN_AGE_MS) };
}

/** One reminder per server: joined inside the window, never played, still here, tracked, not reminded yet. */
export function activationNudgeEligible(
  row: { joinedAt: Date; firstPlayAt?: Date; leftAt?: Date; backfilled?: boolean; activationNudgeAt?: Date },
  now: number
): boolean {
  if (row.firstPlayAt || row.leftAt || row.backfilled || row.activationNudgeAt) return false;
  const age = now - new Date(row.joinedAt).getTime();
  return Number.isFinite(age) && age >= ACTIVATION_NUDGE_MIN_AGE_MS && age <= ACTIVATION_NUDGE_MAX_AGE_MS;
}

// ── Return nudge ────────────────────────────────────────────────────────────

/** A server that played only in its first session gets the "come back" card this long after its first song… */
export const RETURN_NUDGE_MIN_AGE_MS = 48 * 3_600_000;
/** …and no later than this. */
export const RETURN_NUDGE_MAX_AGE_MS = 96 * 3_600_000;
/** Songs this soon after the first one are the same first session. */
export const FIRST_SESSION_MS = 6 * 3_600_000;

/** First-play range the hourly sweep looks at. */
export function returnNudgeWindow(now: number): { firstPlayAfter: Date; firstPlayBefore: Date } {
  return { firstPlayAfter: new Date(now - RETURN_NUDGE_MAX_AGE_MS), firstPlayBefore: new Date(now - RETURN_NUDGE_MIN_AGE_MS) };
}

/**
 * One card per server: it played, inside the window, nothing since its first
 * session (`lastActivityAt` = its latest song, autoplay included, command or
 * game), still here, tracked, not nudged yet. A server that added Bypass
 * again after its first session was just welcomed: no second card.
 */
export function returnNudgeEligible(
  row: { firstPlayAt?: Date; joinedAt?: Date; leftAt?: Date; backfilled?: boolean; returnNudgeAt?: Date },
  lastActivityAt: Date | null | undefined,
  now: number
): boolean {
  if (!row.firstPlayAt || row.leftAt || row.backfilled || row.returnNudgeAt) return false;
  const firstPlay = new Date(row.firstPlayAt).getTime();
  const age = now - firstPlay;
  if (!Number.isFinite(age) || age < RETURN_NUDGE_MIN_AGE_MS || age > RETURN_NUDGE_MAX_AGE_MS) return false;
  const firstSessionEnd = firstPlay + FIRST_SESSION_MS;
  if (row.joinedAt && new Date(row.joinedAt).getTime() > firstSessionEnd) return false;
  return !lastActivityAt || new Date(lastActivityAt).getTime() <= firstSessionEnd;
}

// ── Day-3 check-in ──────────────────────────────────────────────────────────

/** A server that played gets the "what would you add or change?" card this long after joining… */
export const CHECKIN_MIN_AGE_MS = 48 * 3_600_000;
/** …and no later than this. */
export const CHECKIN_MAX_AGE_MS = 96 * 3_600_000;
/** Never this soon after an activation or return nudge in the same server. */
export const CHECKIN_NUDGE_GAP_MS = 24 * 3_600_000;

/** The check-in card deletes itself after a week: answers after that would be about old news. */
export const CHECKIN_POST_TTL_MS = 7 * 86_400_000;

/**
 * Two one-tap 👍/👎 questions (the ended player card's and the day-3
 * check-in) never land in a server on the same day.
 */
export const FEEDBACK_ASK_GAP_S = 86_400;
/** The ended card's "How did it sound?" slot: once per server a week (services/sessionEnd.ts). */
export const SESSION_ASK_COOLDOWN_S = 7 * 86_400;
export const sessionAskKey = (guildId: string) => `feedback:session:ask:${guildId}`;
/** Set for FEEDBACK_ASK_GAP_S when the check-in posts: the ended card does not ask meanwhile. */
export const checkinRecentKey = (guildId: string) => `feedback:checkin:recent:${guildId}`;

/** Whether the ended card asked within FEEDBACK_ASK_GAP_S, from what is left of its slot (Redis TTL; -2 = none). */
export function sessionAskedRecently(slotTtlS: number): boolean {
  return slotTtlS > SESSION_ASK_COOLDOWN_S - FEEDBACK_ASK_GAP_S;
}

/** Join-date range the hourly sweep looks at. */
export function checkinWindow(now: number): { joinedAfter: Date; joinedBefore: Date } {
  return { joinedAfter: new Date(now - CHECKIN_MAX_AGE_MS), joinedBefore: new Date(now - CHECKIN_MIN_AGE_MS) };
}

/**
 * One card per server, ever: joined inside the window, played at least once,
 * still here, tracked, not asked yet, and no other one-time card in the last
 * CHECKIN_NUDGE_GAP_MS (the next hourly sweep tries again).
 */
export function checkinEligible(
  row: { joinedAt?: Date; firstPlayAt?: Date; leftAt?: Date; backfilled?: boolean; checkinAt?: Date; activationNudgeAt?: Date; returnNudgeAt?: Date },
  now: number
): boolean {
  if (!row.joinedAt || !row.firstPlayAt || row.leftAt || row.backfilled || row.checkinAt) return false;
  const age = now - new Date(row.joinedAt).getTime();
  if (!Number.isFinite(age) || age < CHECKIN_MIN_AGE_MS || age > CHECKIN_MAX_AGE_MS) return false;
  return [row.activationNudgeAt, row.returnNudgeAt].every((at) => !at || now - new Date(at).getTime() >= CHECKIN_NUDGE_GAP_MS);
}
