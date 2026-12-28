import "server-only";
import { connectToDatabase } from "@/lib/mongodb";
import { type BadgeFacts, badgeStates, nextEvent, activeEvent, periodEndOf, type SkinId, tasksFor, taskStates } from "../../../shared/rewards";
import { chooseSkin, type Pass, readPass, type RewardCollection, type RewardDb } from "../../../shared/rewardsRead";

/** The Pass of one person on the site: the same reads the bot's /pass uses (shared/rewardsRead.ts). */

async function db(): Promise<RewardDb> {
  const connection = await connectToDatabase();
  return (name) => connection.collection(name) as unknown as RewardCollection;
}

/** Null when the database can't be read (logged). */
export async function getPass(userId: string): Promise<Pass | null> {
  try {
    return await readPass(await db(), userId);
  } catch (error) {
    console.error("[pass] read:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function setSkin(userId: string, skin: SkinId | null): Promise<boolean> {
  return chooseSkin(await db(), userId, skin);
}

/** A half-filled pass for the demo account: made-up progress, real tasks. */
export function demoPass(now = Date.now()): Pass {
  const some = { listen: 14, together: 6, request: 2, artists: ["a", "b", "c"], days: ["1", "2"], done: [] as string[] };
  const facts: BadgeFacts = {
    tasks: 9, fullWeeks: 0, bestStreak: 5, minutes: 1_130, together: 190, requests: 74, artists: 31,
    podiums: 0, referrals: 0, reports: 0, early: 1, encore: 0, weekend: 0,
  };
  const daily = tasksFor("daily", now);
  const event = activeEvent(now);
  const next = nextEvent(now);
  return {
    daily: taskStates(daily, { ...some, done: [daily[0].id] }),
    dailyEndsAt: periodEndOf("daily", now),
    weekly: taskStates(tasksFor("weekly", now), some),
    weeklyEndsAt: periodEndOf("weekly", now),
    event: event ? { ...event, task: taskStates([event.task], some)[0] } : null,
    next: { kind: next.kind, startsAt: next.startsAt },
    badges: badgeStates(facts, ["doors_open", "streak_3", "hours_10", "requests_50", "artists_25", "early"]),
    fresh: [],
    skin: "crates",
    referrals: 0,
    week: { points: 214, rank: 8 },
  };
}
