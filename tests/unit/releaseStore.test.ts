import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FILTERS, type ArtistSummary } from "../../shared/releases";
import type { ReleaseStore } from "../../services/releases/types";
import { createMongoReleaseStore } from "../../services/releases/mongoStore";
import * as models from "../../models/Releases";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

/** Set to a throwaway database (dropped per test), e.g. mongodb://127.0.0.1:27017/release_store_test */
const MONGO_URI = process.env.RELEASES_MONGO_TEST_URI;

const now = new Date("2026-11-27T12:00:00Z");
const artist = (n: number): ArtistSummary => ({ id: String(n).padStart(22, "a"), name: `Artist ${n}`, image: null, verified: false });
const follow = (ownerType: "user" | "guild", ownerId: string, n: number) => ({
  ownerType,
  ownerId,
  artistId: artist(n).id,
  artistName: artist(n).name,
  artistImage: null,
  filters: { ...DEFAULT_FILTERS },
  muted: false,
  createdBy: "u1"
});

function contract(name: string, make: () => Promise<ReleaseStore>, enabled = true) {
describe.runIf(enabled)(`ReleaseStore contract (${name})`, () => {
  let store: ReleaseStore;
  beforeEach(async () => {
    store = await make();
  });

  it("addFollow returns added, then exists for the same owner+artist", async () => {
    expect(await store.addFollow(follow("user", "u1", 1))).toBe("added");
    expect(await store.addFollow(follow("user", "u1", 1))).toBe("exists");
    expect(await store.addFollow(follow("guild", "g1", 1))).toBe("added");
    expect((await store.listFollows("user", "u1")).map((f) => f.artistId)).toEqual([artist(1).id]);
  });

  it("addFollow returns limit at 100 user follows and 50 guild follows", async () => {
    for (let i = 0; i < 100; i++) expect(await store.addFollow(follow("user", "u1", i))).toBe("added");
    expect(await store.addFollow(follow("user", "u1", 100))).toBe("limit");
    for (let i = 0; i < 50; i++) await store.addFollow(follow("guild", "g1", i));
    expect(await store.addFollow(follow("guild", "g1", 50))).toBe("limit");
  });

  it("ensureTracked creates an unbaselined record due now and keeps an existing one unchanged", async () => {
    const created = await store.ensureTracked(artist(1), now);
    expect(created).toMatchObject({ artistId: artist(1).id, baselined: false, failures: 0, knownReleaseIds: [] });
    expect(created.nextCheckAt.getTime()).toBe(now.getTime());
    await store.saveTracked({ ...created, baselined: true, knownReleaseIds: ["x"] });
    const again = await store.ensureTracked(artist(1), new Date(now.getTime() + 1000));
    expect(again.baselined).toBe(true);
    expect(again.knownReleaseIds).toEqual(["x"]);
  });

  it("claimDue returns only due records, at most limit, and leases them for 5 minutes", async () => {
    for (let i = 0; i < 3; i++) await store.ensureTracked(artist(i), now);
    const later = await store.ensureTracked(artist(9), now);
    await store.saveTracked({ ...later, nextCheckAt: new Date(now.getTime() + 3600_000) });
    const claimed = await store.claimDue(now, 2);
    expect(claimed).toHaveLength(2);
    expect(await store.claimDue(now, 10)).toHaveLength(1);
    expect(await store.claimDue(now, 10)).toHaveLength(0);
    const leased = await store.getTracked(claimed[0].artistId);
    expect(leased!.nextCheckAt.getTime()).toBe(now.getTime() + 5 * 60_000);
  });

  it("insertRelease and insertDelivery return false on duplicates", async () => {
    const release = {
      id: "r".repeat(22), name: "Song", type: "SINGLE" as const, date: "2026-11-20", precision: "DAY" as const,
      cover: { small: null, medium: null, large: null }, url: "https://open.spotify.com/album/x", trackCount: 1,
      artists: [], kind: "release" as const, artistIds: [artist(1).id], variants: 0
    };
    expect(await store.insertRelease(release, now)).toBe(true);
    expect(await store.insertRelease(release, now)).toBe(false);
    expect(await store.insertRelease({ ...release, kind: "prerelease" }, now)).toBe(true);
    // A collab found again through its second artist adds that artist.
    expect(await store.insertRelease({ ...release, artistIds: [artist(2).id] }, now)).toBe(false);
    const merged = await store.recentReleasesFor([artist(2).id], new Date(0));
    expect(merged.find((r) => r.kind === "release")?.artistIds.sort()).toEqual([artist(1).id, artist(2).id].sort());
    const delivery = { releaseId: release.id, kind: "release" as const, target: "user:u1" as const, status: {} };
    expect(await store.insertDelivery(delivery, now)).toBe(true);
    expect(await store.insertDelivery(delivery, now)).toBe(false);
    expect(await store.insertDelivery({ ...delivery, target: "channel:c1" }, now)).toBe(true);
    const inbox = await store.inbox("u1", new Date(0), 10);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].release?.name).toBe("Song");
  });

  it("keeps an outbox of releases whose alerts were not confirmed", async () => {
    const release = {
      id: "o".repeat(22), name: "Song", type: "SINGLE" as const, date: "2026-11-20", precision: "DAY" as const,
      cover: { small: null, medium: null, large: null }, url: "https://open.spotify.com/album/x", trackCount: 1,
      artists: [], kind: "release" as const, artistIds: [artist(1).id], variants: 0
    };
    await store.insertRelease(release, now);
    expect((await store.pendingReleases(new Date(now.getTime() - 3600_000), 10)).map((r) => r.id)).toEqual([release.id]);
    await store.markNotified(release.id, "release");
    expect(await store.pendingReleases(new Date(0), 10)).toEqual([]);
    // A second followed artist on the same release puts it back in the outbox.
    await store.insertRelease({ ...release, artistIds: [artist(2).id] }, now);
    expect((await store.pendingReleases(new Date(0), 10)).map((r) => r.id)).toEqual([release.id]);
    await store.markNotified(release.id, "release");
    await store.insertRelease({ ...release, artistIds: [artist(2).id] }, now);
    expect(await store.pendingReleases(new Date(0), 10)).toEqual([]);
  });

  it("lists followed artists that have no tracking record", async () => {
    await store.addFollow(follow("user", "u1", 1));
    await store.addFollow(follow("guild", "g1", 1));
    await store.addFollow(follow("user", "u1", 2));
    await store.ensureTracked(artist(2), now);
    expect(await store.untrackedFollows(10)).toEqual([{ id: artist(1).id, name: artist(1).name, image: null, verified: false }]);
  });

  it("getPrefs returns defaults without persisting them", async () => {
    expect(await store.getPrefs("u1")).toEqual({ userId: "u1", dm: true, push: false, dmBlockedAt: null, digestThreshold: 4, locale: null });
    const updated = await store.updatePrefs("u1", { push: true });
    expect(updated).toMatchObject({ dm: true, push: true });
  });

  it("wantsFeatures ignores muted follows", async () => {
    await store.addFollow({ ...follow("user", "u1", 1), filters: { ...DEFAULT_FILTERS, features: true }, muted: true });
    expect(await store.wantsFeatures(artist(1).id)).toBe(false);
    await store.updateFollow("user", "u1", artist(1).id, { muted: false });
    expect(await store.wantsFeatures(artist(1).id)).toBe(true);
  });

  it("followersOf returns follows of any listed artist", async () => {
    await store.addFollow(follow("user", "u1", 1));
    await store.addFollow(follow("guild", "g1", 2));
    await store.addFollow(follow("user", "u2", 3));
    expect((await store.followersOf([artist(1).id, artist(2).id])).map((f) => f.ownerId).sort()).toEqual(["g1", "u1"]);
    expect(await store.countFollowers(artist(3).id)).toBe(1);
  });
});
}

contract("memory", async () => new MemoryReleaseStore());

if (MONGO_URI) {
  beforeAll(async () => {
    await mongoose.connect(MONGO_URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
}

contract(
  "mongo",
  async () => {
    await Promise.all(Object.values(models).map((m) => m.deleteMany({})));
    return createMongoReleaseStore();
  },
  Boolean(MONGO_URI)
);
