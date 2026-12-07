import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expiringKey, scheduleDelete, sweepExpiringPosts } from "../../services/expiringPosts";

const NOW = Date.parse("2026-12-06T12:00:00Z");

/** Sorted-set subset the module uses. */
function fakeRedis() {
  const sets = new Map<string, Map<string, number>>();
  const of = (key: string) => sets.get(key) ?? sets.set(key, new Map()).get(key)!;
  return {
    sets,
    async zadd(key: string, score: number, member: string) {
      of(key).set(member, score);
      return 1;
    },
    async zrem(key: string, member: string) {
      return of(key).delete(member) ? 1 : 0;
    },
    async zrange(key: string, _start: number, _stop: number, _ws: "WITHSCORES") {
      return [...of(key).entries()].flatMap(([m, s]) => [m, String(s)]);
    },
    async expire() {
      return 1;
    }
  };
}

const flush = () => new Promise((r) => setImmediate(r));

describe("expiring posts", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("remembers a post until its timer deletes it", async () => {
    const redis = fakeRedis();
    const message = { id: "m1", channelId: "c1", client: { user: { id: "bot" } }, delete: vi.fn(async () => undefined) };
    await scheduleDelete(message, 60_000, { redis });
    expect(redis.sets.get(expiringKey("bot"))?.get("c1:m1")).toBe(NOW + 60_000);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(message.delete).toHaveBeenCalledOnce();
    expect(redis.sets.get(expiringKey("bot"))?.size).toBe(0);
  });

  it("still deletes when Redis is unavailable", async () => {
    const message = { id: "m1", channelId: "c1", client: { user: { id: "bot" } }, delete: vi.fn(async () => undefined) };
    const broken = { ...fakeRedis(), zadd: async () => Promise.reject(new Error("down")) };
    await scheduleDelete(message, 1000, { redis: broken });
    await vi.advanceTimersByTimeAsync(1000);
    expect(message.delete).toHaveBeenCalledOnce();
  });

  it("after a restart deletes overdue posts now and the rest when due, forgetting each", async () => {
    const redis = fakeRedis();
    const key = expiringKey("bot");
    await redis.zadd(key, NOW - 5000, "c1:old");
    await redis.zadd(key, NOW + 30_000, "c2:new");
    await redis.zadd(key, NOW - 1, "c3:gone");
    const deleted: string[] = [];
    const deleteMessage = vi.fn(async (channelId: string, messageId: string) => {
      if (messageId === "gone") throw new Error("Unknown Message");
      deleted.push(`${channelId}:${messageId}`);
    });

    await sweepExpiringPosts("bot", { redis, deleteMessage });
    await flush();
    expect(deleted).toEqual(["c1:old"]);
    expect([...redis.sets.get(key)!.keys()]).toEqual(["c2:new"]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(deleted).toEqual(["c1:old", "c2:new"]);
    expect(redis.sets.get(key)!.size).toBe(0);
  });
});
