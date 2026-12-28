/**
 * Mongo reads of the Pass, shared by the bot and the dashboard. Takes a
 * function that names a collection (`mongoose.connection.collection`), so each
 * side uses its own mongoose. Server-only.
 */
import { referralRef } from "./growth";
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
  REFERRAL_LISTEN_MINUTES,
  REFERRAL_LISTENERS,
  type RewardEvent,
  type SkinId,
  skinUnlocked,
  taskStates,
  type TaskState,
  tasksFor,
  WEEKLY_TASKS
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

/** Servers looked at per person: far more than any badge asks for, and a limit on the reads. */
const REFERRALS_READ = 25;
const LISTENERS_READ = 50;

/**
 * How many servers have REFERRAL_LISTENERS people of their own. The people
 * found in fewest servers are taken first, and so are the servers with such
 * people, so a friend who is in all of them does not cost one its place.
 */
export function serversWithOwnListeners(servers: string[][]): number {
  const seenIn = new Map<string, number>();
  for (const id of servers.flat()) seenIn.set(id, (seenIn.get(id) ?? 0) + 1);
  const taken = new Set<string>();
  let count = 0;
  const shared = (people: string[]) => people.reduce((n, id) => n + seenIn.get(id)!, 0) / people.length;
  const order = servers.filter((people) => people.length >= REFERRAL_LISTENERS).sort((a, b) => shared(a) - shared(b));
  for (const people of order) {
    const free = people.filter((id) => !taken.has(id)).sort((a, b) => seenIn.get(a)! - seenIn.get(b)!);
    if (free.length < REFERRAL_LISTENERS) continue;
    for (const id of free.slice(0, REFERRAL_LISTENERS)) taken.add(id);
    count++;
  }
  return count;
}

/** Servers the person brought where enough other people have listened, each person counting for one of them. */
async function countReferrals(db: RewardDb, userId: string): Promise<number> {
  const brought = await db("guildacquisitions")
    .find({ ref: referralRef(userId), firstPlayAt: { $exists: true }, leftAt: { $exists: false } }, { ...TIMEOUT, projection: { guildId: 1 } })
    .sort({ joinedAt: 1 })
    .limit(REFERRALS_READ)
    .toArray();
  const listeners = await Promise.all(
    brought.map(({ guildId }) =>
      db("listenerguildxp")
        .find({ guildId, userId: { $ne: userId }, minutes: { $gte: REFERRAL_LISTEN_MINUTES } }, { ...TIMEOUT, projection: { userId: 1 } })
        .limit(LISTENERS_READ)
        .toArray()
    )
  );
  return serversWithOwnListeners(listeners.map((rows) => rows.map((r): string => r.userId)));
}

/**
 * What the period rows still kept say about tasks done. The account's own
 * counters go on for good but are written after the task is marked done, so
 * one lost write must not cost a badge that comes back a year later.
 */
async function doneInRows(db: RewardDb, userId: string): Promise<Pick<BadgeFacts, "tasks" | "fullWeeks" | "encore" | "weekend">> {
  const rows: Array<Pick<IRewardProgress, "period" | "done">> = await db(REWARD_COLLECTIONS.progress)
    .find({ userId, "done.0": { $exists: true } }, { ...TIMEOUT, projection: { period: 1, done: 1 } })
    .toArray();
  const of = (prefix: string) => rows.filter((r) => r.period.startsWith(prefix));
  return {
    tasks: rows.reduce((n, r) => n + r.done.length, 0),
    fullWeeks: of("w").filter((r) => r.done.length >= WEEKLY_TASKS).length,
    encore: of("e:encore").length,
    weekend: of("e:weekend").length
  };
}

/** Everything the badges are read from. */
export async function readFacts(db: RewardDb, userId: string, account: Partial<IRewardAccount> | null): Promise<BadgeFacts> {
  const [profile, referrals, reports, rows] = await Promise.all([
    db("listenerprofiles").findOne(
      { userId },
      { ...TIMEOUT, projection: { bestStreak: 1, minutes: 1, requests: 1, createdAt: 1, "artists.key": 1 } }
    ),
    countReferrals(db, userId),
    db("feedbacks").countDocuments({ userId, status: "done", kind: { $in: ["bug", "idea"] } }, TIMEOUT),
    doneInRows(db, userId)
  ]);
  const since = profile?.createdAt ? new Date(profile.createdAt).getTime() : Infinity;
  return {
    tasks: Math.max(account?.tasks ?? 0, rows.tasks),
    fullWeeks: Math.max(account?.fullWeeks ?? 0, rows.fullWeeks),
    bestStreak: profile?.bestStreak ?? 0,
    minutes: profile?.minutes ?? 0,
    together: account?.together ?? 0,
    requests: profile?.requests ?? 0,
    artists: profile?.artists?.length ?? 0,
    podiums: account?.podiums ?? 0,
    referrals,
    reports,
    early: since < Date.parse(`${EARLY_UNTIL}T00:00:00Z`) ? 1 : 0,
    encore: Math.max(account?.encore ?? 0, rows.encore),
    weekend: Math.max(account?.weekend ?? 0, rows.weekend)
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
