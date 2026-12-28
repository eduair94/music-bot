import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn(async () => ({ data: {} })));
vi.mock("axios", () => ({ default: { request } }));

import { BotListService, type PostClock } from "../../services/botLists";

/** A shared clock like the Redis one: what one process wrote, the next one reads. */
function memoryClock() {
  const at = new Map<string, number>();
  const ttl = new Map<string, number>();
  const clock: PostClock = {
    async last(site, botId) {
      return at.get(`${site}:${botId}`) ?? 0;
    },
    async mark(site, botId, when, ttlMs) {
      at.set(`${site}:${botId}`, when);
      ttl.set(`${site}:${botId}`, ttlMs);
    }
  };
  return { clock, at, ttl };
}

const client = {
  user: { id: "bot1" },
  guilds: { cache: Object.assign([], { size: 42, reduce: () => 100, filter: () => ({ size: 1 }) }) },
  shard: null,
  ws: { shards: { size: 1 } },
  application: { commands: { cache: { size: 68 } } }
} as any;

const posted = () => request.mock.calls.map((c: any) => String(c[0].url));

describe("bot list stats across restarts", () => {
  const env = { ...process.env };
  beforeEach(() => {
    request.mockClear();
    process.env.DISCORDPLACE_TOKEN = "t1";
    process.env.TOPGG_TOKEN = "t2";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("does not post to discord.place again when a previous process posted within 6 h", async () => {
    const shared = memoryClock();
    const now = Date.now();
    shared.at.set("discord.place:bot1", now - 60 * 60 * 1000);

    await new BotListService(shared.clock).postStats(client);

    expect(posted().some((u) => u.includes("discord.place"))).toBe(false);
    expect(posted().some((u) => u.includes("top.gg"))).toBe(true);
  });

  it("posts once the window has passed and records the post for the next process", async () => {
    const shared = memoryClock();
    shared.at.set("discord.place:bot1", Date.now() - 7 * 60 * 60 * 1000);

    await new BotListService(shared.clock).postStats(client);
    expect(posted().filter((u) => u.includes("discord.place"))).toHaveLength(1);
    expect(shared.at.get("discord.place:bot1")).toBeGreaterThan(Date.now() - 5000);
    expect(shared.ttl.get("discord.place:bot1")).toBeGreaterThanOrEqual(6 * 60 * 60 * 1000);

    // A restart right after: a new process with the same shared clock stays quiet.
    request.mockClear();
    await new BotListService(shared.clock).postStats(client);
    expect(posted().some((u) => u.includes("discord.place"))).toBe(false);
  });

  it("waits a long-interval site's whole interval from start when nothing says when it last posted", async () => {
    const shared = memoryClock();
    await new BotListService(shared.clock).postStats(client);
    expect(posted().some((u) => u.includes("discord.place"))).toBe(false);
    expect(posted().some((u) => u.includes("top.gg"))).toBe(true);

    request.mockClear();
    const sevenHoursAgo = Date.now() - 7 * 60 * 60 * 1000;
    await new BotListService(shared.clock, sevenHoursAgo).postStats(client);
    expect(posted().some((u) => u.includes("discord.place"))).toBe(true);
  });

  it("still posts when the shared clock is unavailable", async () => {
    const broken: PostClock = {
      last: async () => {
        throw new Error("redis down");
      },
      mark: async () => {
        throw new Error("redis down");
      }
    };
    await new BotListService(broken).postStats(client);
    expect(posted().some((u) => u.includes("top.gg"))).toBe(true);
    expect(posted().some((u) => u.includes("discord.place"))).toBe(false);
    request.mockClear();
    await new BotListService(broken, Date.now() - 7 * 60 * 60 * 1000).postStats(client);
    expect(posted().some((u) => u.includes("discord.place"))).toBe(true);
  });
});

describe("thediscordlist.com", () => {
  const env = { ...process.env };
  beforeEach(() => {
    request.mockClear();
    process.env.THEDISCORDLIST_TOKEN = "t3";
  });
  afterEach(() => {
    process.env = { ...env };
  });
  const sent = (path: string) => request.mock.calls.map((c: any) => c[0]).find((r: any) => r.url === `https://thediscordlist.com/api/bots/bot1/${path}`);

  it("gets the server count and the commands as its API takes them", async () => {
    const commands = [{ name: "play", description: "Play a song" }];
    const service = new BotListService(memoryClock().clock);
    await service.postStats(client);
    await service.postCommands({ ...client, rest: { get: async () => commands } });

    expect(sent("stats")).toMatchObject({ method: "post", data: { server_count: 42, shard_count: 1 }, headers: { Authorization: "Bearer t3" } });
    expect(sent("commands")).toMatchObject({ method: "post", data: { commands }, headers: { Authorization: "Bearer t3" } });
  });
});
