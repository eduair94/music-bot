import { beforeEach, describe, expect, it, vi } from "vitest";

/** Enough of Redis for the marker: GET, SET [EX] [NX], and the two compare-and-set scripts. */
const store = vi.hoisted(() => new Map<string, string>());
const redis = vi.hoisted(() => ({
  get: async (key: string) => store.get(key) ?? null,
  set: async (key: string, value: string, ...args: unknown[]) => {
    if (args.includes("NX") && store.has(key)) return null;
    store.set(key, value);
    return "OK";
  },
  eval: async (script: string, _keys: number, key: string, expected: string) => {
    if (store.get(key) !== expected) return 0;
    if (script.includes("'del'")) store.delete(key);
    return 1;
  }
}));
vi.mock("../../shared/services/redis", () => ({ getRedis: () => redis, isRedisAvailable: async () => true }));

import { claimFollowMarker, readFollowMarker, refreshFollowMarker, releaseFollowMarker } from "../../services/follow/marker";

const G = "100000000000000001";
const mine = { instance: 2, userId: "u1", voiceChannelId: "v1", session: "2:a" };

beforeEach(() => store.clear());

describe("follow marker", () => {
  it("lets only one session claim a server", async () => {
    expect(await claimFollowMarker(G, mine)).toBe(true);
    expect(await claimFollowMarker(G, { ...mine, instance: 3, session: "3:b" })).toBe(false);
    expect(await readFollowMarker(G)).toEqual(mine);
  });

  it("replaces a marker this instance left behind before a restart", async () => {
    await claimFollowMarker(G, { ...mine, session: "2:old" });
    expect(await claimFollowMarker(G, mine)).toBe(true);
    expect((await readFollowMarker(G))?.session).toBe("2:a");
  });

  it("releases and refreshes only its own marker, never one claimed since", async () => {
    await claimFollowMarker(G, mine);
    await releaseFollowMarker(G, mine);
    expect(await readFollowMarker(G)).toBeNull();

    const other = { ...mine, instance: 3, session: "3:b" };
    await claimFollowMarker(G, other);
    // A late refresh or release from the ended session leaves the new one alone.
    await refreshFollowMarker(G, mine);
    await releaseFollowMarker(G, mine);
    expect(await readFollowMarker(G)).toEqual(other);
  });
});
