import { beforeEach, describe, expect, it } from "vitest";
import { ApiBackoff } from "../../services/releases/api";
import { FollowService } from "../../services/releases/follows";
import { ReleaseWatcher } from "../../services/releases/watcher";
import { DEFAULT_FILTERS, type ArtistSummary, type ReleaseSummary } from "../../shared/releases";
import { FakeReleaseSource } from "./helpers/fakeReleaseSource";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

const A: ArtistSummary = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", image: "https://i.scdn.co/a", verified: true };
const NOW = new Date("2026-11-27T12:00:00Z");
const single: ReleaseSummary = {
  id: "r".repeat(22), name: "Hit", type: "SINGLE", date: "2026-11-20T00:00:00Z", precision: "DAY",
  cover: { small: null, medium: null, large: null }, url: `https://open.spotify.com/album/${"r".repeat(22)}`, trackCount: 1, artists: []
};
const user = { type: "user" as const, id: "u1" };

describe("FollowService", () => {
  let store: MemoryReleaseStore;
  let source: FakeReleaseSource;
  let follows: FollowService;

  beforeEach(() => {
    store = new MemoryReleaseStore();
    source = new FakeReleaseSource();
    source.artists.set(A.id, A);
    source.countsById.set(A.id, { albums: 0, singles: 1, compilations: 0 });
    source.latestById.set(A.id, { albums: [], singles: [single] });
    const watcher = new ReleaseWatcher({ store, source, sink: { notify: async () => {} }, freshPerMin: 6, now: () => NOW, random: () => 0.5 });
    follows = new FollowService({ store, source, baseline: (id) => watcher.baseline(id), now: () => NOW });
  });

  it("follow by link adds a follow and returns the latest release after baseline", async () => {
    const outcome = await follows.follow(user, `https://open.spotify.com/artist/${A.id}?si=x`, "u1");
    expect(outcome).toMatchObject({ ok: true, status: "added", artist: { id: A.id, name: "Bad Bunny" } });
    expect(outcome.ok && outcome.latest?.id).toBe(single.id);
    expect(store.follows[0]).toMatchObject({ ownerType: "user", ownerId: "u1", artistId: A.id, artistImage: A.image, filters: DEFAULT_FILTERS, createdBy: "u1" });
    expect((await store.getTracked(A.id))?.baselined).toBe(true);
  });

  it("follow twice reports exists", async () => {
    await follows.follow(user, A.id, "u1");
    expect(await follows.follow(user, A.id, "u1")).toMatchObject({ ok: true, status: "exists" });
  });

  it("follow returns limit at 100", async () => {
    for (let i = 0; i < 100; i++) {
      await store.addFollow({ ownerType: "user", ownerId: "u1", artistId: String(i).padStart(22, "z"), artistName: "x", artistImage: null, filters: DEFAULT_FILTERS, muted: false, createdBy: "u1" });
    }
    expect(await follows.follow(user, A.id, "u1")).toEqual({ ok: false, reason: "limit" });
  });

  it("follow by a typed name picks the matching search result", async () => {
    source.artists.set("x".repeat(22), { id: "x".repeat(22), name: "Bad Bunny Tribute Band", image: null, verified: false });
    expect(await follows.follow(user, "bad bunny", "u1")).toMatchObject({ ok: true, artist: { id: A.id } });
  });

  it("follow reports unknown artists and empty input", async () => {
    expect(await follows.follow(user, "zzzz nobody", "u1")).toEqual({ ok: false, reason: "not_found" });
    expect(await follows.follow(user, "0".repeat(22), "u1")).toEqual({ ok: false, reason: "not_found" });
    expect(await follows.follow(user, "   ", "u1")).toEqual({ ok: false, reason: "invalid" });
  });

  it("follow is unavailable when the API backs off", async () => {
    source.failNext = new ApiBackoff(1000);
    expect(await follows.follow(user, A.id, "u1")).toEqual({ ok: false, reason: "unavailable" });
  });

  it("still follows when the baseline fails", async () => {
    const B: ArtistSummary = { id: "06HL4z0CvFAxyc27GXpf02", name: "Taylor Swift", image: null, verified: true };
    source.artists.set(B.id, B); // never tracked before
    const watcherFail = new FollowService({ store, source, baseline: async () => { throw new Error("down"); }, now: () => NOW });
    const outcome = await watcherFail.follow(user, B.id, "u1");
    expect(outcome).toMatchObject({ ok: true, status: "added", latest: null });
  });

  it("unfollow removes the follow; the watcher drops the tracked artist later (no race with a new follow)", async () => {
    await follows.follow(user, A.id, "u1");
    expect(await follows.unfollow(user, A.id)).toBe(true);
    expect(store.follows).toHaveLength(0);
    expect(await store.getTracked(A.id)).not.toBeNull();
    expect(await follows.unfollow(user, A.id)).toBe(false);
  });

  it("list joins each follow with its tracked latest release", async () => {
    await follows.follow(user, A.id, "u1");
    const list = await follows.list(user);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ artistId: A.id, latest: { id: single.id } });
  });

  it("setFilters and setMuted update the follow", async () => {
    await follows.follow(user, A.id, "u1");
    expect(await follows.setFilters(user, A.id, { ...DEFAULT_FILTERS, features: true })).toBe(true);
    expect(await follows.setMuted(user, A.id, true)).toBe(true);
    expect(store.follows[0]).toMatchObject({ muted: true, filters: { features: true } });
  });

  it("latestFeed lists recent releases of followed artists, newest first", async () => {
    await follows.follow(user, A.id, "u1");
    await store.insertRelease({ ...single, id: "n".repeat(22), name: "Newer", date: "2026-11-26T00:00:00Z", kind: "release", artistIds: [A.id], variants: 0, artists: [{ id: A.id, name: A.name }] }, NOW);
    const feed = await follows.latestFeed("u1", 30);
    expect(feed.map((r) => r.name)).toEqual(["Newer", "Hit"]);
    expect(await follows.latestFeed("u1", 3)).toHaveLength(1);
  });
});
