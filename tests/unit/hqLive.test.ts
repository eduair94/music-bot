import { beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({ posted: new Set<string>() }));
vi.mock("../../shared/services/redis", () => ({
  getRedis: () => ({
    smembers: async () => [...redis.posted],
    sadd: async (_key: string, ...ids: string[]) => void ids.forEach((id) => redis.posted.add(id)),
    srem: async (_key: string, ...ids: string[]) => void ids.forEach((id) => redis.posted.delete(id))
  })
}));

import { onCounterVoice, updateCounters } from "../../services/hq/counters";
import { COUNTERS, counterName, releasesIn, releasesToPost, type SiteUpdate, updatesToPost } from "../../services/hq/logic";
import { postUpdates } from "../../services/hq/updates";
import { CHANGELOG } from "../../shared/changelog";
import { UPDATES } from "../../dashboard/src/data/updates";

const NOW = Date.UTC(2026, 11, 29, 21);
const STATS = { servers: 165, members: 104_920, listeningHours: 1356, songsPlayed: 10_621 };
const site = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

beforeEach(() => {
  redis.posted.clear();
  vi.unstubAllGlobals();
});

describe("live counters", () => {
  const voice = (name: string) => {
    const channel: any = { type: 2, name };
    channel.setName = vi.fn(async (next: string) => void (channel.name = next));
    return channel;
  };
  const hqWith = (...channels: any[]): any => ({ guild: () => ({ channels: { cache: new Map(channels.map((c, i) => [i, c])) } }) });

  it("read like the numbers of the status page", () => {
    expect(COUNTERS.map((c) => counterName(c, STATS))).toEqual(["🌍 Servers: 165", "👥 Members reached: 104.9K", "🎧 Hours played: 1,356", "🎵 Songs played: 10,621"]);
  });

  it("rename only the channels whose number moved", async () => {
    const servers = voice("🌍 Servers: …");
    const songs = voice("🎵 Songs played: 10,621");
    const lounge = voice("🎵・Music Lounge");
    site(STATS);
    expect(await updateCounters(hqWith(servers, songs, lounge))).toBe(1);
    expect(servers.name).toBe("🌍 Servers: 165");
    expect(songs.setName).not.toHaveBeenCalled();
    expect(lounge.setName).not.toHaveBeenCalled();
  });

  it("keep the last number when one is missing, zero, or the site is down", async () => {
    const servers = voice("🌍 Servers: 165");
    const songs = voice("🎵 Songs played: 10,621");
    site({ ...STATS, servers: 0, songsPlayed: null });
    expect(await updateCounters(hqWith(servers, songs))).toBe(0);
    site({ error: "Stats unavailable" }, 503);
    expect(await updateCounters(hqWith(servers, songs))).toBe(0);
    vi.stubGlobal("fetch", async () => new Response("<html>challenge</html>"));
    expect(await updateCounters(hqWith(servers, songs))).toBe(0);
    expect(servers.name).toBe("🌍 Servers: 165");
  });

  it("ask nobody when the channels do not exist", async () => {
    site(STATS);
    expect(await updateCounters(hqWith(voice("🎵・Music Lounge")))).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("entering a counter", () => {
  const enter = (channel: string | null, guild = "hq") => ({ guild: { id: guild }, channel: channel && { name: channel }, disconnect: vi.fn(async () => undefined) }) as any;
  const hq: any = { guild: () => ({ id: "hq" }) };

  it("sends the person out, and leaves every other channel and server alone", async () => {
    const inside = enter("🌍 Servers: 165");
    await onCounterVoice(hq, inside);
    expect(inside.disconnect).toHaveBeenCalledTimes(1);
    for (const state of [enter("🎵・Music Lounge"), enter(null), enter("🌍 Servers: 3", "another server")]) {
      await onCounterVoice(hq, state);
      expect(state.disconnect).not.toHaveBeenCalled();
    }
  });
});

describe("improvements in #changelog", () => {
  let messages: any[] = [];
  const channel: any = {
    messages: { fetch: async () => new Map(messages.map((m, i) => [i, m])) },
    send: vi.fn(async (payload: any) => void messages.push({ author: { id: "bot" }, components: payload.components }))
  };
  const hq: any = { client: { user: { id: "bot" } }, channel: () => channel };
  const line = (id: string, date = "2026-12-29", text = `It "works" with ${id}`): SiteUpdate => ({ id, date, kind: "fix", text });
  const shown = () => JSON.stringify(messages.map((m) => m.components.map((c: any) => c.toJSON())));

  beforeEach(() => {
    messages = [];
    channel.send.mockClear();
  });

  it("are posted once, together, without pinging anyone", async () => {
    site({ updates: [line("b"), line("a")] });
    expect(await postUpdates(hq, NOW)).toBe(2);
    expect(await postUpdates(hq, NOW)).toBe(0);
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel.send.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
    expect(shown().indexOf("with a")).toBeLessThan(shown().indexOf("with b"));
  });

  it("are not repeated when Redis forgets them, nor when a moderator removes the post", async () => {
    site({ updates: [line("a")] });
    await postUpdates(hq, NOW);
    redis.posted.clear();
    expect(await postUpdates(hq, NOW)).toBe(0);
    redis.posted.add("a");
    messages = [];
    expect(await postUpdates(hq, NOW)).toBe(0);
  });

  it("are posted when they say the same as an earlier one", async () => {
    site({ updates: [line("a", "2026-12-28", "SoundCloud songs play again.")] });
    await postUpdates(hq, NOW);
    site({ updates: [line("b", "2026-12-29", "SoundCloud songs play again."), line("a", "2026-12-28", "SoundCloud songs play again.")] });
    expect(await postUpdates(hq, NOW)).toBe(1);
  });

  it("are tried again when Discord refused the post", async () => {
    site({ updates: [line("a")] });
    channel.send.mockRejectedValueOnce(new Error("Service Unavailable"));
    await expect(postUpdates(hq, NOW)).rejects.toThrow();
    expect(await postUpdates(hq, NOW)).toBe(1);
  });

  it("stay quiet about old ones and about a broken answer", async () => {
    site({ updates: [line("old", "2026-12-20")] });
    expect(await postUpdates(hq, NOW)).toBe(0);
    site({ updates: "no" });
    expect(await postUpdates(hq, NOW)).toBe(0);
    site({}, 500);
    expect(await postUpdates(hq, NOW)).toBe(0);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("fit in one message however long their lines are", () => {
    const many = Array.from({ length: 40 }, (_, i) => line(`u${i}`, "2026-12-29", `${i} `.padEnd(240, "x")));
    const batch = updatesToPost(many, [], [], NOW);
    expect(batch).toHaveLength(12);
    expect(batch[0].id).toBe("u39");
    expect(updatesToPost(many, batch.map((u) => u.id), [], NOW)[0].id).toBe("u27");
  });

  it("take the site's real list as it is", async () => {
    site({ updates: UPDATES });
    const newest = Date.parse(`${UPDATES[0].date}T12:00:00Z`);
    expect(await postUpdates(hq, newest)).toBeGreaterThan(0);
    expect(shown()).toContain(JSON.stringify(UPDATES.find((u) => redis.posted.has(u.id))!.text).slice(1, -1));
  });
});

describe("releases", () => {
  const releases = [
    { version: "4.1.0", date: "2026-12-27" },
    { version: "4.2.0", date: "2026-12-28" }
  ];

  it("already announced are read from the channel, not from an improvement that names the version", () => {
    expect(releasesIn(releases, ["## 🆕 v4.1.0 · Crew perks", "Fixed since v4.2.0"])).toEqual(["4.1.0"]);
  });

  it("are announced once", () => {
    expect(releasesToPost(releases, [], NOW).map((r) => r.version)).toEqual(["4.1.0", "4.2.0"]);
    expect(releasesToPost(releases, ["4.1.0"], NOW).map((r) => r.version)).toEqual(["4.2.0"]);
  });

  it("never come back once smaller posts pushed them out of the channel's recent messages", () => {
    const later = Date.parse("2027-02-01T00:00:00Z");
    expect(releasesToPost(CHANGELOG.filter((r) => r.date < "2027-01-01"), [], later)).toEqual([]);
  });
});
