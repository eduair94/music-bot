import { type IListenerProfile, ListenerGuildXp, ListenerProfile } from "../../models/ListenerProfile";
import { type Award, emptyXpState, type ProfileStats } from "./logic";

/**
 * Profile reads and writes. A write reads the row, applies a pure update from
 * logic.ts and stores it only if nobody wrote in between (`rev`); on a clash
 * it reads again. Several bots can award the same person at once safely.
 */

const RETRIES = 4;

export function statsOf(doc: Partial<IListenerProfile> | null, day: string): ProfileStats {
  const base = emptyXpState(day);
  return {
    xp: doc?.xp ?? base.xp,
    day: doc?.day || day,
    listenXpToday: doc?.listenXpToday ?? 0,
    requestXpToday: doc?.requestXpToday ?? 0,
    streak: doc?.streak ?? 0,
    bestStreak: doc?.bestStreak ?? 0,
    lastListenDay: doc?.lastListenDay ?? null,
    minutes: doc?.minutes ?? 0,
    songs: doc?.songs ?? 0,
    requests: doc?.requests ?? 0,
    artists: (doc?.artists ?? []).map((a) => ({ key: a.key, name: a.name, minutes: a.minutes }))
  };
}

export interface ProfileWrite {
  userId: string;
  /** "" when the caller does not know it: the stored one stays. */
  username: string;
  guildId: string | null;
  day: string;
  /** `who.crew`: the person is in the official server (services/hq/crew.ts). */
  update: (stats: ProfileStats, who: { crew: boolean }) => { stats: ProfileStats; award: Award };
}

/** Applies `update` to the person's profile. Returns the award, or null when it could not be stored. */
export async function writeProfile(write: ProfileWrite): Promise<Award | null> {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const doc = await ListenerProfile.findOne({ userId: write.userId }).lean<IListenerProfile>().exec();
    const { stats, award } = write.update(statsOf(doc, write.day), { crew: Boolean(doc?.crewSince) });
    const fields = { ...stats, username: write.username || (doc?.username ?? "") };
    try {
      if (!doc) {
        await ListenerProfile.create({ userId: write.userId, ...fields, rev: 1 });
      } else {
        const res = await ListenerProfile.updateOne(
          { userId: write.userId, rev: doc.rev ?? 0 },
          { $set: fields, $inc: { rev: 1 } }
        ).exec();
        if (res.matchedCount === 0) continue;
      }
    } catch (error) {
      // Two first writes at once: the other one created the row, read it again.
      if ((error as { code?: number })?.code === 11000) continue;
      throw error;
    }
    // Minutes past the daily XP cap still count as hours on the server board.
    const minutes = stats.minutes - (doc?.minutes ?? 0);
    if (write.guildId && (award.gained > 0 || minutes > 0)) {
      await addGuildXp(write.guildId, write.userId, award.gained, minutes);
    }
    return award;
  }
  return null;
}

/**
 * The server's share of an award. Never throws: the profile already has the
 * XP, and a caller told "not stored" would pay it again.
 */
async function addGuildXp(guildId: string, userId: string, xp: number, minutes: number): Promise<void> {
  const add = () => ListenerGuildXp.updateOne({ guildId, userId }, { $inc: { xp, minutes } }, { upsert: true }).exec();
  try {
    // Two first writes at once: the other one created the row, so the second try finds it.
    await add().catch((error) => ((error as { code?: number })?.code === 11000 ? add() : Promise.reject(error)));
  } catch (error) {
    console.warn("[Levels] Server XP not stored:", (error as Error)?.message ?? error);
  }
}

export async function readProfile(userId: string): Promise<IListenerProfile | null> {
  return ListenerProfile.findOne({ userId }).lean<IListenerProfile>().exec();
}

/** The person's place among everyone by XP (1 = first). */
export async function globalRank(xp: number): Promise<number> {
  return (await ListenerProfile.countDocuments({ xp: { $gt: xp } }).exec()) + 1;
}

export async function guildLeaderboard(guildId: string, limit = 10): Promise<Array<{ userId: string; xp: number; minutes: number }>> {
  return ListenerGuildXp.find({ guildId, xp: { $gt: 0 } })
    .sort({ xp: -1 })
    .limit(limit)
    .select({ userId: 1, xp: 1, minutes: 1, _id: 0 })
    .lean<Array<{ userId: string; xp: number; minutes: number }>>()
    .exec();
}

export async function guildRank(guildId: string, userId: string): Promise<{ rank: number; xp: number; minutes: number } | null> {
  const row = await ListenerGuildXp.findOne({ guildId, userId }).lean<{ xp: number; minutes?: number }>().exec();
  if (!row || !row.xp) return null;
  const ahead = await ListenerGuildXp.countDocuments({ guildId, xp: { $gt: row.xp } }).exec();
  return { rank: ahead + 1, xp: row.xp, minutes: row.minutes ?? 0 };
}

/** People with listening XP in a server (the length of its leaderboard). */
export async function guildListenerCount(guildId: string): Promise<number> {
  return ListenerGuildXp.countDocuments({ guildId, xp: { $gt: 0 } }).exec();
}
