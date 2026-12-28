/**
 * Mongo reads of the Pass, shared by the bot and the dashboard. Takes a
 * function that names a collection (`mongoose.connection.collection`), so each
 * side uses its own mongoose. Server-only.
 */
import { REFERRAL_MIN_MEMBERS, referralRef } from "./growth";
import { type IRewardAccount, type IRewardProgress, REWARD_COLLECTIONS } from "./rewardModels";
import {
  activeEvent,
  type BadgeFacts,
  type BadgeState,
  badgeStates,
  EARLY_UNTIL,
  isSkinId,
  nextEvent,
  periodEndOf,
  periodKeyOf,
  type RewardEvent,
  type SkinId,
  skinUnlocked,
  taskStates,
  type TaskState,
  tasksFor
} from "./rewards";

interface Cursor {
  sort(spec: Record<string, 1 | -1>): Cursor;
  limit(n: number): Cursor;
  toArray(): Promise<any[]>;
}

export interface RewardCollection {
  findOne(filter: any, options?: any): Promise<any>;
  find(filter: any, options?: any): Cursor;
  countDocuments(filter: any, options?: any): Promise<number>;
  updateOne(filter: any, update: any, options?: any): Promise<{ modifiedCount: number; matchedCount: number }>;
}

export type RewardDb = (collection: string) => RewardCollection;

const TIMEOUT = { maxTimeMS: 5_000 };

export function ownedBadges(account: Partial<IRewardAccount> | null | undefined): string[] {
  return (account?.badges ?? []).map((b) => b.id);
}

/** The skin in use: the chosen one, while its badge is held. */
export function skinInUse(account: Partial<IRewardAccount> | null | undefined): SkinId | null {
  const skin = account?.skin;
  return isSkinId(skin) && skinUnlocked(skin, ownedBadges(account)) ? skin : null;
}

export function readAccount(db: RewardDb, userId: string): Promise<IRewardAccount | null> {
  return db(REWARD_COLLECTIONS.accounts).findOne({ userId }, TIMEOUT);
}

/** Everything the badges are read from. */
export async function readFacts(db: RewardDb, userId: string, account: Partial<IRewardAccount> | null): Promise<BadgeFacts> {
  const [profile, referrals, reports] = await Promise.all([
    db("listenerprofiles").findOne(
      { userId },
      { ...TIMEOUT, projection: { bestStreak: 1, minutes: 1, requests: 1, createdAt: 1, "artists.key": 1 } }
    ),
    db("guildacquisitions").countDocuments(
      { ref: referralRef(userId), firstPlayAt: { $exists: true }, leftAt: { $exists: false }, memberCount: { $gte: REFERRAL_MIN_MEMBERS } },
      TIMEOUT
    ),
    db("feedbacks").countDocuments({ userId, status: "done", kind: { $in: ["bug", "idea"] } }, TIMEOUT)
  ]);
  const since = profile?.createdAt ? new Date(profile.createdAt).getTime() : Infinity;
  return {
    tasks: account?.tasks ?? 0,
    fullWeeks: account?.fullWeeks ?? 0,
    bestStreak: profile?.bestStreak ?? 0,
    minutes: profile?.minutes ?? 0,
    together: account?.together ?? 0,
    requests: profile?.requests ?? 0,
    artists: profile?.artists?.length ?? 0,
    podiums: account?.podiums ?? 0,
    referrals,
    reports,
    early: since < Date.parse(`${EARLY_UNTIL}T00:00:00Z`) ? 1 : 0,
    encore: account?.encore ?? 0,
    weekend: account?.weekend ?? 0
  };
}

export interface Pass {
  daily: TaskState[];
  dailyEndsAt: number;
  weekly: TaskState[];
  weeklyEndsAt: number;
  /** The event on now, with this person's progress. */
  event: (Omit<RewardEvent, "task"> & { task: TaskState }) | null;
  next: Pick<RewardEvent, "kind" | "startsAt">;
  badges: BadgeState[];
  /** Badges earned since they last looked. */
  fresh: string[];
  skin: SkinId | null;
  referrals: number;
  /** This week's points and place among everyone (null before the first point). */
  week: { points: number; rank: number } | null;
}

/** Everything the Pass shows of one person. */
export async function readPass(db: RewardDb, userId: string, now = Date.now()): Promise<Pass> {
  const event = activeEvent(now);
  const dayKey = periodKeyOf("daily", now);
  const weekKey = periodKeyOf("weekly", now);
  const progress = db(REWARD_COLLECTIONS.progress);
  const [account, rows] = await Promise.all([
    readAccount(db, userId),
    progress.find({ userId, period: { $in: [dayKey, weekKey, ...(event ? [event.key] : [])] } }, TIMEOUT).toArray() as Promise<IRewardProgress[]>
  ]);
  const row = (key: string) => rows.find((r) => r.period === key) ?? null;
  const points = row(weekKey)?.points ?? 0;
  const [facts, ahead] = await Promise.all([
    readFacts(db, userId, account),
    points > 0 ? progress.countDocuments({ period: weekKey, points: { $gt: points } }, TIMEOUT) : Promise.resolve(0)
  ]);
  const seenAt = account?.seenAt ? new Date(account.seenAt).getTime() : 0;
  const next = nextEvent(now);
  return {
    daily: taskStates(tasksFor("daily", now), row(dayKey)),
    dailyEndsAt: periodEndOf("daily", now),
    weekly: taskStates(tasksFor("weekly", now), row(weekKey)),
    weeklyEndsAt: periodEndOf("weekly", now),
    event: event ? { ...event, task: taskStates([event.task], row(event.key))[0] } : null,
    next: { kind: next.kind, startsAt: next.startsAt },
    badges: badgeStates(facts, ownedBadges(account)),
    fresh: (account?.badges ?? []).filter((b) => new Date(b.at).getTime() > seenAt).map((b) => b.id),
    skin: skinInUse(account),
    referrals: facts.referrals,
    week: points > 0 ? { points, rank: ahead + 1 } : null
  };
}

/** Puts a skin on the card (null = back to the usual art). False when its badge is not held. */
export async function chooseSkin(db: RewardDb, userId: string, skin: SkinId | null): Promise<boolean> {
  if (skin && !skinUnlocked(skin, ownedBadges(await readAccount(db, userId)))) return false;
  await db(REWARD_COLLECTIONS.accounts).updateOne({ userId }, { $set: { skin } });
  return true;
}

/** The person has seen their badges: none is new any more. */
export async function markSeen(db: RewardDb, userId: string, now = Date.now()): Promise<void> {
  await db(REWARD_COLLECTIONS.accounts).updateOne({ userId }, { $set: { seenAt: new Date(now) } });
}
