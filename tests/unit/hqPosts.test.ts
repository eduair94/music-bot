import { beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({ keys: new Set<string>(), posted: new Set<string>() }));
vi.mock("../../shared/services/redis", () => ({
  getRedis: () => ({
    set: async (key: string) => (redis.keys.has(key) ? null : (redis.keys.add(key), "OK")),
    del: async (key: string) => void redis.keys.delete(key),
    smembers: async () => [...redis.posted],
    sadd: async (_key: string, id: string) => void redis.posted.add(id)
  })
}));
vi.mock("../../services/ai/claudeCredits", () => ({
  claudeCredits: () => ({ generateJson: async () => ({ data: { question: "Vinyl or streaming tonight?", answers: [{ text: "Vinyl", emoji: "💿" }, { text: "Streaming", emoji: "📱" }] } }) })
}));
vi.mock("../../services/hq/cards", () => ({ renderStatsCard: async () => Buffer.from("png") }));

import { postDailyPoll } from "../../services/hq/daily";
import { postVideos } from "../../services/hq/videos";

let messages: any[] = [];
let failing = false;
const channel: any = {
  type: 0,
  messages: { fetch: async ({ limit }: { limit: number }) => new Map(messages.slice(-limit).map((m) => [m.id, m])) },
  send: vi.fn(async (payload: any) => {
    if (failing) throw new Error("Service Unavailable");
    const m = {
      id: String(messages.length),
      author: { id: "bot", bot: true },
      content: payload.content ?? "",
      createdTimestamp: Date.now(),
      poll: payload.poll ? { question: payload.poll.question, answers: [] } : null,
      react: async () => undefined
    };
    messages.push(m);
    return m;
  })
};
const hq: any = { client: { user: { id: "bot" } }, guild: () => null, channel: () => channel, role: () => null };

beforeEach(() => {
  redis.keys.clear();
  redis.posted.clear();
  messages = [];
  failing = false;
  channel.send.mockClear();
});

describe("the daily poll", () => {
  const chatter = (n: number, at: number) => {
    for (let i = 0; i < n; i++) messages.push({ id: `p${messages.length}`, author: { id: "x", bot: false }, content: "hi", createdTimestamp: at, poll: null, system: false });
  };

  it("goes out once a day however busy the channel is", async () => {
    for (let hour = 15; hour < 24; hour++) {
      const now = new Date(Date.UTC(2026, 11, 28, hour));
      await postDailyPoll(hq, now);
      chatter(150, now.getTime());
    }
    expect(channel.send).toHaveBeenCalledTimes(1);
    await postDailyPoll(hq, new Date(Date.UTC(2026, 11, 29, 15)));
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  it("is tried again when Discord refused it", async () => {
    const now = new Date(Date.UTC(2026, 11, 28, 15));
    failing = true;
    await expect(postDailyPoll(hq, now)).rejects.toThrow();
    failing = false;
    expect(await postDailyPoll(hq, now)).toBe(true);
  });
});

describe("videos", () => {
  it("are posted once, and not again when a moderator removes the post", async () => {
    const feed = "<entry><yt:videoId>aaaaaaaaaaa</yt:videoId><title>T</title><published>2026-12-20T10:00:00+00:00</published></entry>";
    vi.stubGlobal("fetch", async () => new Response(feed));
    expect(await postVideos(hq)).toBe(1);
    expect(await postVideos(hq)).toBe(0);
    messages = [];
    expect(await postVideos(hq)).toBe(0);
    vi.unstubAllGlobals();
  });
});
