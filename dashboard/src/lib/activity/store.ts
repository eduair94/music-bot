import "server-only";
import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { createRedisSubscriber, getRedis } from "../redis";
import {
  abandonMatch,
  type MatchSecret,
  type MatchState,
  nextDeadline,
  type RoomState,
  step,
  type StoredAnswer,
} from "./engine";

/**
 * The games Activity's rooms in Redis. One JSON document per instance holds
 * the room (lib/activity/engine.ts); a match's answers (the secret) and each
 * round's answers live under their own keys, so nothing that builds a view can
 * read them by mistake. Changes run under a short per-room lock and publish
 * the new version on `activity:ev:<instanceId>`, which wakes the long polls.
 */

const ROOM_TTL_S = 6 * 3600;
const ANSWERS_TTL_S = 2 * 3600;
const LOCK_TTL_MS = 8000;
const LOCK_WAIT_MS = 4000;
/** A player counts as here when their client polled within this window. */
export const ACTIVE_MS = 20_000;
/** A verified (instance, user) pair is trusted this long before Discord is asked again. */
const MEMBER_TTL_S = 10 * 60;

const keys = {
  room: (id: string) => `activity:room:${id}`,
  lock: (id: string) => `activity:lock:${id}`,
  seen: (id: string) => `activity:seen:${id}`,
  member: (id: string, userId: string) => `activity:member:${id}:${userId}`,
  events: (id: string) => `activity:ev:${id}`,
  secret: (matchId: string) => `activity:secret:${matchId}`,
  answers: (matchId: string, round: number) => `activity:ans:${matchId}:${round}`,
};

export class RoomUnavailableError extends Error {}

function redis(): Redis {
  const client = getRedis();
  if (!client) throw new RoomUnavailableError("Redis is not configured");
  return client;
}

export async function loadRoom(instanceId: string): Promise<RoomState | null> {
  const raw = await redis().get(keys.room(instanceId));
  return raw ? (JSON.parse(raw) as RoomState) : null;
}

async function saveRoom(state: RoomState): Promise<void> {
  await redis()
    .multi()
    .set(keys.room(state.instanceId), JSON.stringify(state), "EX", ROOM_TTL_S)
    .publish(keys.events(state.instanceId), String(state.v))
    .exec();
}

const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** Run `fn` holding the room's lock (a Redis SET NX with a token, released only by its holder). */
export async function withRoomLock<T>(instanceId: string, fn: () => Promise<T>): Promise<T> {
  const client = redis();
  const token = randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  while ((await client.set(keys.lock(instanceId), token, "PX", LOCK_TTL_MS, "NX")) !== "OK") {
    if (Date.now() > deadline) throw new RoomUnavailableError("Room is busy");
    await new Promise((resolve) => setTimeout(resolve, 30 + Math.random() * 40));
  }
  try {
    return await fn();
  } finally {
    await client.eval(RELEASE, 1, keys.lock(instanceId), token).catch(() => undefined);
  }
}

/**
 * Read, change and save a room under its lock. `fn` gets the stored room (null
 * when there is none) and returns the room to keep; it is saved only when its
 * version moved.
 */
export function mutateRoom(instanceId: string, fn: (state: RoomState | null) => RoomState | null): Promise<RoomState | null> {
  return withRoomLock(instanceId, async () => {
    const current = await loadRoom(instanceId);
    const next = fn(current);
    if (next && (!current || next.v !== current.v)) await saveRoom(next);
    return next ?? current;
  });
}

export async function saveSecret(matchId: string, secret: MatchSecret): Promise<void> {
  await redis().set(keys.secret(matchId), JSON.stringify(secret), "EX", ROOM_TTL_S);
}

export async function loadSecret(matchId: string): Promise<MatchSecret | null> {
  const raw = await redis().get(keys.secret(matchId));
  return raw ? (JSON.parse(raw) as MatchSecret) : null;
}

/** Store a player's answer once per round; false when they had already answered. */
export async function storeAnswer(matchId: string, round: number, userId: string, answer: StoredAnswer): Promise<boolean> {
  const key = keys.answers(matchId, round);
  const [[, set]] = (await redis().multi().hsetnx(key, userId, JSON.stringify(answer)).expire(key, ANSWERS_TTL_S).exec()) as [
    [unknown, number],
  ];
  return set === 1;
}

export async function answersOf(matchId: string, round: number): Promise<Record<string, StoredAnswer>> {
  const raw = await redis().hgetall(keys.answers(matchId, round));
  const out: Record<string, StoredAnswer> = {};
  for (const [userId, value] of Object.entries(raw)) {
    try {
      const parsed = JSON.parse(value) as StoredAnswer;
      if (Number.isInteger(parsed.choice) && typeof parsed.at === "number") out[userId] = parsed;
    } catch {
      /* skip a damaged entry */
    }
  }
  return out;
}

export async function markSeen(instanceId: string, userId: string, now: number): Promise<void> {
  await redis().multi().zadd(keys.seen(instanceId), now, userId).expire(keys.seen(instanceId), ROOM_TTL_S).exec();
}

/** Ids of the players whose client polled in the last ACTIVE_MS. */
export async function activePlayers(instanceId: string, now: number): Promise<Set<string>> {
  return new Set(await redis().zrangebyscore(keys.seen(instanceId), now - ACTIVE_MS, "+inf"));
}

export async function rememberMember(instanceId: string, userId: string): Promise<void> {
  await redis().set(keys.member(instanceId, userId), "1", "EX", MEMBER_TTL_S);
}

export async function isRememberedMember(instanceId: string, userId: string): Promise<boolean> {
  return (await redis().exists(keys.member(instanceId, userId))) === 1;
}

/** Read and forget a /game pick (shared/activityGames.ts launchPickKey). */
export async function takeLaunchPick(key: string): Promise<string | null> {
  const [[, value]] = (await redis().multi().get(key).del(key).exec()) as [[unknown, string | null]];
  return value;
}

/**
 * Apply every stage whose deadline passed (a reveal reads the round's answers
 * and the secret). Cheap when nothing is due: one GET, no lock.
 */
export async function advanceRoom(instanceId: string, now: number): Promise<RoomState | null> {
  const peek = await loadRoom(instanceId);
  if (!peek) return null;
  const due = nextDeadline(peek);
  if (due === null || now < due) return peek;

  return withRoomLock(instanceId, async () => {
    let state = await loadRoom(instanceId);
    if (!state) return null;
    const before = state.v;
    for (let i = 0; i < 12; i++) {
      let next = step(state, now);
      const match: MatchState | null = state.match;
      if (!next && state.phase === "playing" && match?.stage === "open" && now >= match.stageEndsAt) {
        const secret = await loadSecret(match.id);
        next = secret ? step(state, now, { secret, answers: await answersOf(match.id, match.round) }) : abandonMatch(state, "match_lost", now);
      }
      if (!next) break;
      state = next;
    }
    if (state.v !== before) await saveRoom(state);
    return state;
  });
}

// ── Long polling: one Redis subscription per process, any number of waiters ──

type Waiter = (version: number) => void;
const waiters = new Map<string, Set<Waiter>>();
let subscribing: Promise<void> | null = null;

function ensureSubscriber(): Promise<void> {
  if (subscribing) return subscribing;
  subscribing = (async () => {
    const client = createRedisSubscriber();
    if (!client) throw new RoomUnavailableError("Redis is not configured");
    client.on("pmessage", (_pattern: string, channel: string, message: string) => {
      const id = channel.slice("activity:ev:".length);
      const set = waiters.get(id);
      if (!set) return;
      const version = Number(message);
      for (const wake of [...set]) wake(version);
    });
    await client.psubscribe("activity:ev:*");
  })().catch((error) => {
    subscribing = null;
    throw error;
  });
  return subscribing;
}

/** Resolve when the room's version passes `since`, or after `ms`. */
export async function waitForChange(instanceId: string, since: number, ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await ensureSubscriber();
  await new Promise<void>((resolve) => {
    const set = waiters.get(instanceId) ?? new Set<Waiter>();
    waiters.set(instanceId, set);
    const done = () => {
      clearTimeout(timer);
      set.delete(wake);
      if (!set.size) waiters.delete(instanceId);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const wake: Waiter = (version) => {
      if (version > since) done();
    };
    const timer = setTimeout(done, ms);
    set.add(wake);
    signal?.addEventListener("abort", done, { once: true });
  });
}
