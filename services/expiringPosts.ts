import { getRedis } from "../shared/services/redis";
import { withTimeout } from "./growth/logic";

/**
 * Posts the bot deletes after a while (tips, share nudge, ended player cards,
 * the weekly Top 50). The timer alone dies with the process, so each post is
 * also kept in a Redis sorted set
 * (`expiring:<botUserId>`, member `<channelId>:<messageId>`, score = due ms);
 * on ready each bot sweeps its own set: overdue posts go now, the rest when due.
 */

const REDIS_TIMEOUT_MS = 2000;
/** Entries live minutes to a week (weekly chart posts); the key expiry only cleans up after a bot that never comes back. */
const KEY_TTL_S = 8 * 86400;

export interface ExpiringRedis {
  zadd(key: string, score: number, member: string): Promise<unknown>;
  zrem(key: string, member: string): Promise<unknown>;
  zrange(key: string, start: number, stop: number, withScores: "WITHSCORES"): Promise<string[]>;
  expire(key: string, seconds: number): Promise<unknown>;
}

export interface ExpiringMessage {
  id?: string;
  channelId?: string;
  client?: { user?: { id: string } | null };
  delete?: () => Promise<unknown>;
}

export const expiringKey = (botId: string) => `expiring:${botId}`;
const defaultRedis = () => getRedis() as unknown as ExpiringRedis;
const quiet = <T>(p: Promise<T>) => withTimeout(p.catch(() => undefined), REDIS_TIMEOUT_MS, undefined);

/** Deletes `message` after `ttlMs`, surviving a restart in between. Never throws. */
export async function scheduleDelete(message: ExpiringMessage | null | undefined, ttlMs: number, deps: { redis?: ExpiringRedis } = {}): Promise<void> {
  if (!message?.delete) return;
  const botId = message.client?.user?.id;
  const member = message.id && message.channelId ? `${message.channelId}:${message.id}` : null;
  const redis = botId && member ? (deps.redis ?? defaultRedis()) : null;
  const key = botId ? expiringKey(botId) : "";

  setTimeout(() => {
    void message.delete!().catch(() => undefined);
    if (redis && member) void quiet(redis.zrem(key, member));
  }, ttlMs).unref?.();

  if (redis && member) {
    await quiet(redis.zadd(key, Date.now() + ttlMs, member));
    await quiet(redis.expire(key, KEY_TTL_S));
  }
}

/** On ready: deletes this bot's overdue posts and re-arms the timers of the rest. Never throws. */
export async function sweepExpiringPosts(
  botId: string,
  deps: { redis?: ExpiringRedis; deleteMessage: (channelId: string, messageId: string) => Promise<unknown> }
): Promise<void> {
  const redis = deps.redis ?? defaultRedis();
  const key = expiringKey(botId);
  const flat = (await quiet(redis.zrange(key, 0, -1, "WITHSCORES"))) ?? [];
  const now = Date.now();
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const member = flat[i];
    const due = Number(flat[i + 1]);
    const [channelId, messageId] = member.split(":");
    const run = () => {
      void deps
        .deleteMessage(channelId, messageId)
        .catch(() => undefined)
        .finally(() => void quiet(redis.zrem(key, member)));
    };
    if (!Number.isFinite(due) || due <= now) run();
    else setTimeout(run, due - now).unref?.();
  }
}
