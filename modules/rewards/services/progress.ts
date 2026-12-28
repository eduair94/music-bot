import type { IRewardProgress } from "../../../shared/rewardModels";
import {
  activeEvent,
  type BadgeId,
  earnsPodium,
  newBadges,
  newlyDone,
  PODIUM_MIN_POINTS,
  periodEndOf,
  periodKeyOf,
  RANKED_MINUTES_PER_DAY,
  type Task,
  tasksFor,
  utcDayKey
} from "../../../shared/rewards";
import { ownedBadges, readFacts } from "../../../shared/rewardsRead";
import { rewardDb } from "../../../services/levels/awards";
import { artistKey, awardBonus } from "../../../services/levels/logic";
import { writeProfile } from "../../../services/levels/store";
import type { ListeningMinute } from "../../../structs/activityEvents";
import { RewardAccount, RewardProgress, RewardWeek } from "../models";

/**
 * Turns listening into progress: counters per day, week and event, tasks done
 * (paid in listening XP), weekly points and badges.
 *
 * Several bots write at once, so every counter is an atomic `$inc`/`$addToSet`
 * and a task or badge belongs to whoever manages to add it to the row: nobody
 * is paid twice. Runs on every instance; each person's minute reaches exactly
 * one of them (services/levels/tracker.ts claims it).
 */

const DAY_MS = 86_400_000;
/** Closed weeks whose podiums can still be counted for someone who comes back. */
const KEPT_WEEKS = 4;
/** Rows are kept this long after their period, for those podiums and for support questions. */
const KEEP_MS = KEPT_WEEKS * 7 * DAY_MS;
/** Badges are checked on the first minute of a day and every this many minutes after. */
const BADGE_CHECK_MINUTES = 5;

/** What a person just got, for whoever tells them. */
export interface Earned {
  userId: string;
  tasks: Task[];
  badges: BadgeId[];
  /** Listening level before and after the XP of the tasks. */
  levels: { from: number; to: number } | null;
}

/** Two bots creating the same row at once: the second hits the unique index and finds it on the next try. */
async function retryOnDuplicate<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if ((error as { code?: number })?.code !== 11000) throw error;
    return write();
  }
}

interface Counts {
  $inc?: Record<string, number>;
  $addToSet?: Record<string, string>;
}

function bump(userId: string, period: string, endsAt: number, counts: Counts): Promise<IRewardProgress> {
  return retryOnDuplicate(
    () =>
      RewardProgress.findOneAndUpdate(
        { userId, period },
        { ...counts, $setOnInsert: { expiresAt: new Date(endsAt + KEEP_MS) } },
        { upsert: true, returnDocument: "after" }
      )
        .lean<IRewardProgress>()
        .exec() as Promise<IRewardProgress>
  );
}

function addToAccount(userId: string, $inc: Record<string, number>): Promise<unknown> {
  return retryOnDuplicate(() => RewardAccount.updateOne({ userId }, { $inc }, { upsert: true }).exec());
}

async function addPoints(userId: string, guildId: string, points: number, at: number): Promise<void> {
  const week = periodKeyOf("weekly", at);
  const endsAt = periodEndOf("weekly", at);
  await Promise.all([
    bump(userId, week, endsAt, { $inc: { points } }),
    retryOnDuplicate(() =>
      RewardWeek.updateOne(
        { userId, week, guildId },
        { $inc: { points }, $setOnInsert: { expiresAt: new Date(endsAt + KEEP_MS) } },
        { upsert: true }
      ).exec()
    )
  ]);
}

/** Marks a task done and pays it. Null when another write got there first. */
async function finishTask(who: Person, task: Task, period: string, at: number): Promise<{ from: number; to: number } | null> {
  const { userId, guildId } = who;
  const claim = { userId, period };
  const row = await RewardProgress.findOneAndUpdate({ ...claim, done: { $ne: task.id } }, { $addToSet: { done: task.id } }, { returnDocument: "after" })
    .lean<IRewardProgress>()
    .exec();
  if (!row) return null;
  const award = await writeProfile({
    userId,
    username: who.username,
    guildId,
    day: utcDayKey(at),
    update: (stats) => awardBonus(stats, task.xp)
  }).catch((error) => {
    console.warn("[Rewards] Task XP not stored:", (error as Error)?.message ?? error);
    return null;
  });
  if (!award) {
    // Given back: the next minute tries again.
    await RewardProgress.updateOne(claim, { $pull: { done: task.id } }).exec();
    return null;
  }
  const fullWeek = task.period === "weekly" && row.done.length === tasksFor("weekly", at).length;
  const event = task.period === "event" ? activeEvent(at) : null;
  // The task is done and paid: a write lost here is only logged (readFacts also reads what the rows say).
  await Promise.all([
    addToAccount(userId, { tasks: 1, ...(fullWeek ? { fullWeeks: 1 } : {}), ...(event ? { [event.kind]: 1 } : {}) }).catch(warn),
    addPoints(userId, guildId, task.xp, at).catch(warn)
  ]);
  return { from: award.levelBefore, to: award.levelAfter };
}

interface Person {
  userId: string;
  username: string;
  guildId: string;
}

/** Adds to every period on now, then finishes the tasks that reached their target. */
async function record(who: Person, at: number, counts: (period: "daily" | "weekly" | "event") => Counts, points: (daily: IRewardProgress) => number): Promise<Earned & { daily: IRewardProgress }> {
  const { userId, guildId } = who;
  const event = activeEvent(at);
  const periods = [
    { key: periodKeyOf("daily", at), endsAt: periodEndOf("daily", at), counts: counts("daily"), tasks: tasksFor("daily", at) },
    { key: periodKeyOf("weekly", at), endsAt: periodEndOf("weekly", at), counts: counts("weekly"), tasks: tasksFor("weekly", at) },
    ...(event ? [{ key: event.key, endsAt: event.endsAt, counts: counts("event"), tasks: [event.task] }] : [])
  ];
  const rows = await Promise.all(periods.map((p) => bump(userId, p.key, p.endsAt, p.counts)));
  const minutePoints = points(rows[0]);
  if (minutePoints > 0) await addPoints(userId, guildId, minutePoints, at);

  const earned: Earned = { userId, tasks: [], badges: [], levels: null };
  // One after another: each payment writes the same listening profile.
  for (const [i, period] of periods.entries()) {
    for (const task of newlyDone(period.tasks, rows[i])) {
      const levels = await finishTask(who, task, period.key, at);
      if (!levels) continue;
      earned.tasks.push(task);
      earned.levels = { from: earned.levels?.from ?? levels.from, to: levels.to };
    }
  }
  return { ...earned, daily: rows[0] };
}

/** A minute heard. Returns what each person earned with it (people who earned nothing are left out). */
export async function recordMinute(minute: ListeningMinute, usernameOf: (userId: string) => string): Promise<Earned[]> {
  const { guildId, at, userIds } = minute;
  const artist = minute.artist ? artistKey(minute.artist) : "";
  const together = userIds.length > 1;
  const counts = (period: string): Counts => ({
    $inc: { listen: 1, ...(together ? { together: 1 } : {}) },
    ...(artist || period === "weekly" ? { $addToSet: { ...(artist ? { artists: artist } : {}), ...(period === "weekly" ? { days: utcDayKey(at) } : {}) } } : {})
  });
  const results = await Promise.all(
    userIds.map(async (userId) => {
      try {
        const earned = await record({ userId, username: usernameOf(userId), guildId }, at, counts, (daily) => (daily.listen <= RANKED_MINUTES_PER_DAY ? 1 : 0));
        if (together) await addToAccount(userId, { together: 1 });
        if (earned.tasks.length || earned.daily.listen % BADGE_CHECK_MINUTES === 1) earned.badges = await grantBadges(userId, at);
        return earned;
      } catch (error) {
        warn(error);
        return null;
      }
    })
  );
  return results.filter((r): r is NonNullable<typeof r> => Boolean(r && (r.tasks.length || r.badges.length)));
}

/** This person heard a song they asked for. */
export async function recordRequest(who: Person, at: number): Promise<Earned | null> {
  try {
    const earned = await record(who, at, () => ({ $inc: { request: 1 } }), () => 0);
    if (!earned.tasks.length) return null;
    earned.badges = await grantBadges(who.userId, at);
    return earned;
  } catch (error) {
    warn(error);
    return null;
  }
}

/** Counts the podiums of the weeks closed since the last count, once, on the person's first check of a new week. */
async function settleWeek(userId: string, settledWeek: string | null | undefined, now: number): Promise<number> {
  const week = periodKeyOf("weekly", now);
  if (settledWeek === week) return 0;
  const closed = Array.from({ length: KEPT_WEEKS }, (_, i) => periodKeyOf("weekly", now - (i + 1) * 7 * DAY_MS)).filter((w) => !settledWeek || w >= settledWeek);
  const rows = await RewardWeek.find({ userId, week: { $in: closed }, points: { $gte: PODIUM_MIN_POINTS } })
    .lean<Array<{ week: string; guildId: string; points: number }>>()
    .exec();
  let podiums = 0;
  for (const { week: of, guildId, points } of rows) {
    const [ahead, people] = await Promise.all([
      RewardWeek.countDocuments({ guildId, week: of, points: { $gt: points } }).exec(),
      RewardWeek.countDocuments({ guildId, week: of, points: { $gte: PODIUM_MIN_POINTS } }).exec()
    ]);
    if (earnsPodium(ahead + 1, people)) podiums++;
  }
  const claim = await RewardAccount.updateOne({ userId, settledWeek: { $ne: week } }, { $set: { settledWeek: week }, $inc: { podiums } }).exec();
  return claim.modifiedCount === 1 ? podiums : 0;
}

/** Stores the badges the person has earned and does not have yet; returns the ones this call added. */
export async function grantBadges(userId: string, now = Date.now()): Promise<BadgeId[]> {
  const account = await retryOnDuplicate(() =>
    RewardAccount.findOneAndUpdate({ userId }, { $setOnInsert: { userId } }, { upsert: true, returnDocument: "after" }).lean().exec()
  );
  const podiums = await settleWeek(userId, account?.settledWeek, now);
  const facts = await readFacts(rewardDb, userId, account ? { ...account, podiums: (account.podiums ?? 0) + podiums } : null);
  const added: BadgeId[] = [];
  for (const id of newBadges(facts, ownedBadges(account))) {
    const res = await RewardAccount.updateOne({ userId, "badges.id": { $ne: id } }, { $push: { badges: { id, at: new Date(now) } } }).exec();
    if (res.modifiedCount === 1) added.push(id);
  }
  return added;
}

/** A server's week, best first. */
export async function weekTop(guildId: string, limit: number, now = Date.now()): Promise<Array<{ userId: string; value: number }>> {
  const rows = await RewardWeek.find({ guildId, week: periodKeyOf("weekly", now), points: { $gt: 0 } })
    .sort({ points: -1 })
    .limit(limit)
    .lean<Array<{ userId: string; points: number }>>()
    .exec();
  return rows.map((r) => ({ userId: r.userId, value: r.points }));
}

export async function weekRankOf(guildId: string, userId: string, now = Date.now()): Promise<{ rank: number; value: number } | null> {
  const week = periodKeyOf("weekly", now);
  const row = await RewardWeek.findOne({ userId, week, guildId }).lean<{ points: number }>().exec();
  if (!row?.points) return null;
  return { rank: (await RewardWeek.countDocuments({ guildId, week, points: { $gt: row.points } }).exec()) + 1, value: row.points };
}

let lastWarn = 0;
function warn(error: unknown): void {
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn("[Rewards] Progress not stored:", (error as Error)?.message ?? error);
}
