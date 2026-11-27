import { beforeEach, describe, expect, it } from "vitest";
import { ApiBackoff } from "../../services/releases/api";
import { ReleaseWatcher, type DetectedRelease } from "../../services/releases/watcher";
import { backoffMs, DEFAULT_FILTERS, type ArtistSummary, type ReleaseSummary } from "../../shared/releases";
import { FakeReleaseSource } from "./helpers/fakeReleaseSource";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

const A: ArtistSummary = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", image: null, verified: true };
const B: ArtistSummary = { id: "06HL4z0CvFAxyc27GXpf02", name: "Taylor Swift", image: null, verified: true };
const C: ArtistSummary = { id: "1uNFoZAHBGtllmzznpCI3s", name: "Justin Bieber", image: null, verified: true };
const T0 = new Date("2026-11-27T12:00:00Z");

const rel = (n: number, date: string | null, extra: Partial<ReleaseSummary> = {}): ReleaseSummary => ({
  id: String(n).padStart(22, "r"),
  name: `Release ${n}`,
  type: "SINGLE",
  date,
  precision: date ? "DAY" : null,
  cover: { small: null, medium: null, large: null },
  url: `https://open.spotify.com/album/${String(n).padStart(22, "r")}`,
  trackCount: 1,
  artists: [],
  ...extra
});

describe("ReleaseWatcher", () => {
  let store: MemoryReleaseStore;
  let source: FakeReleaseSource;
  let sunk: DetectedRelease[][];
  let now: Date;
  let watcher: ReleaseWatcher;

  async function followA(features = false) {
    await store.addFollow({
      ownerType: "user", ownerId: "u1", artistId: A.id, artistName: A.name, artistImage: null,
      filters: { ...DEFAULT_FILTERS, features }, muted: false, createdBy: "u1"
    });
    await store.ensureTracked(A, now);
  }

  async function followArtist(artist: ArtistSummary) {
    await store.addFollow({ ownerType: "user", ownerId: "u1", artistId: artist.id, artistName: artist.name, artistImage: null, filters: { ...DEFAULT_FILTERS }, muted: false, createdBy: "u1" });
    await store.ensureTracked(artist, now);
    source.countsById.set(artist.id, { albums: 0, singles: 0, compilations: 0 });
  }
  const followB = () => followArtist(B);
  const followC = () => followArtist(C);

  /** Move the clock past the artist's next check. */
  async function advance(ms = 3 * 3600_000) {
    now = new Date(now.getTime() + ms);
  }

  beforeEach(() => {
    store = new MemoryReleaseStore();
    source = new FakeReleaseSource();
    sunk = [];
    now = T0;
    watcher = new ReleaseWatcher({
      store,
      source,
      sink: { notify: async (d) => void sunk.push(d) },
      freshPerMin: 60,
      now: () => now,
      random: () => 0.5
    });
    source.countsById.set(A.id, { albums: 1, singles: 1, compilations: 0 });
    source.latestById.set(A.id, { albums: [rel(1, "2026-01-01T00:00:00Z", { type: "ALBUM" })], singles: [rel(2, "2026-11-20T00:00:00Z")] });
  });

  it("baseline marks existing releases known without notifying", async () => {
    await followA();
    expect(await watcher.tick()).toEqual([]);
    const rec = await store.getTracked(A.id);
    expect(rec!.baselined).toBe(true);
    expect(rec!.knownReleaseIds).toEqual(expect.arrayContaining([rel(1, null).id, rel(2, null).id]));
    expect(rec!.latest?.id).toBe(rel(2, null).id);
    expect(store.releases).toHaveLength(0);
  });

  it("does not mark an artist baselined when the API returned no counts", async () => {
    await followA();
    source.countsById.delete(A.id);
    await watcher.tick();
    const rec = await store.getTracked(A.id);
    expect(rec!.baselined).toBe(false);
    expect(rec!.failures).toBe(1);
  });

  it("unchanged counts skip the detail fetch", async () => {
    await followA();
    await watcher.tick();
    await advance();
    source.calls = [];
    expect(await watcher.tick()).toEqual([]);
    expect(source.calls).toEqual([`counts:${A.id}`]);
  });

  it("count change surfaces a fresh single once, with the artist filled in", async () => {
    await followA();
    await watcher.tick();
    await advance();
    source.countsById.set(A.id, { albums: 1, singles: 2, compilations: 0 });
    source.latestById.get(A.id)!.singles.unshift(rel(3, "2026-11-27T00:00:00Z"));
    const detected = await watcher.tick();
    expect(detected.map((d) => d.release.id)).toEqual([rel(3, null).id]);
    expect(detected[0]).toMatchObject({ kind: "release", artistId: A.id });
    expect(detected[0].release.artists).toEqual([{ id: A.id, name: A.name }]);
    expect(store.releases.map((r) => r.id)).toEqual([rel(3, null).id]);
    expect(sunk).toEqual([detected]);
    await advance();
    source.countsById.set(A.id, { albums: 1, singles: 3, compilations: 0 });
    expect(await watcher.tick()).toEqual([]);
  });

  it("old unseen release after a count change is absorbed silently", async () => {
    await followA();
    await watcher.tick();
    await advance();
    source.countsById.set(A.id, { albums: 1, singles: 2, compilations: 0 });
    source.latestById.get(A.id)!.singles.push(rel(4, "2026-09-01T00:00:00Z"));
    expect(await watcher.tick()).toEqual([]);
    expect((await store.getTracked(A.id))!.knownReleaseIds).toContain(rel(4, null).id);
  });

  it("features are fetched only when a follower wants them, and dated via albumDates", async () => {
    await followA(false);
    await watcher.tick();
    expect(source.calls.some((c) => c.startsWith("appearsOn"))).toBe(false);

    await store.updateFollow("user", "u1", A.id, { filters: { ...DEFAULT_FILTERS, features: true } });
    await advance(25 * 3600_000); // daily full check
    source.appearsOnById.set(A.id, [rel(5, null, { type: "ALBUM", artists: [{ id: B.id, name: B.name }] })]);
    source.datesById.set(rel(5, null).id, { date: "2026-11-25", precision: "DAY", type: "ALBUM", trackCount: 12 });
    const first = await watcher.tick();
    // The first features pass after turning them on only learns what exists.
    expect(first).toEqual([]);

    await advance(25 * 3600_000);
    source.appearsOnById.get(A.id)!.unshift(rel(6, null, { artists: [{ id: B.id, name: B.name }] }));
    source.datesById.set(rel(6, null).id, { date: "2026-11-28", precision: "DAY", type: "SINGLE", trackCount: 1 });
    const detected = await watcher.tick();
    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ kind: "feature", artistId: A.id });
    expect(detected[0].release).toMatchObject({ id: rel(6, null).id, date: "2026-11-28", type: "SINGLE", trackCount: 1 });
    // The card names both: the release's own artist and the followed one featured on it.
    expect(detected[0].release.artists).toEqual([{ id: B.id, name: B.name }, { id: A.id, name: A.name }]);
  });

  it("clean and explicit versions arrive as one detection with variants", async () => {
    await followA();
    await watcher.tick();
    await advance();
    source.countsById.set(A.id, { albums: 1, singles: 3, compilations: 0 });
    source.latestById.get(A.id)!.singles.unshift(
      rel(7, "2026-11-27T00:00:00Z", { name: "Hit" }),
      rel(8, "2026-11-27T00:00:00Z", { name: "Hit (Explicit)" })
    );
    const detected = await watcher.tick();
    expect(detected).toHaveLength(1);
    expect(detected[0].variants.map((v) => v.id)).toEqual([rel(8, null).id]);
    expect(store.releases[0].variants).toBe(1);
  });

  it("rate limiting (429) pauses the watcher until Retry-After", async () => {
    await followA();
    source.failNext = new ApiBackoff(120_000, 429);
    expect(await watcher.tick()).toEqual([]);
    expect(watcher.pausedUntil).toBe(T0.getTime() + 120_000);
    source.calls = [];
    await advance(60_000);
    expect(await watcher.tick()).toEqual([]);
    expect(source.calls).toEqual([]);
  });

  it("a server error on one artist backs off that artist without pausing the others", async () => {
    await followA();
    await followB();
    source.failFor.set(A.id, new ApiBackoff(300_000, 503));
    await watcher.tick();
    expect(watcher.pausedUntil).toBe(0);
    expect((await store.getTracked(B.id))!.baselined).toBe(true);
    const a = (await store.getTracked(A.id))!;
    expect(a.failures).toBe(1);
    expect(a.nextCheckAt.getTime() - T0.getTime()).toBe(300_000);
  });

  it("several server errors in one pass pause the watcher (the API is down)", async () => {
    await followA();
    await followB();
    await followC();
    for (const id of [A.id, B.id, C.id]) source.failFor.set(id, new ApiBackoff(60_000, 503));
    await watcher.tick();
    expect(watcher.pausedUntil).toBe(T0.getTime() + 60_000);
  });

  it("an artist the API no longer knows backs off instead of being polled every 30 minutes", async () => {
    await followA();
    await watcher.tick();
    await advance();
    source.countsById.delete(A.id);
    await watcher.tick();
    const rec = (await store.getTracked(A.id))!;
    expect(rec.failures).toBe(1);
    expect(rec.nextCheckAt.getTime() - now.getTime()).toBe(backoffMs(1));
  });

  it("a full check spends one budget token per fresh API call", async () => {
    watcher = new ReleaseWatcher({ store, source, sink: { notify: async () => {} }, freshPerMin: 4, now: () => now, random: () => 0.5 });
    await followA();
    await followB();
    await watcher.tick(); // baselining A = counts + albums + singles + preRelease = 4 calls
    expect(source.calls.filter((c) => c.endsWith(A.id))).toHaveLength(4);
    expect(source.calls.some((c) => c.endsWith(B.id))).toBe(false);
    expect((await store.getTracked(B.id))!.baselined).toBe(false);
  });

  it("an on-demand baseline waits for the watcher when the budget is spent", async () => {
    watcher = new ReleaseWatcher({ store, source, sink: { notify: async () => {} }, freshPerMin: 4, now: () => now, random: () => 0.5 });
    await followA();
    await followB();
    await watcher.tick(); // spends the budget on A
    source.calls = [];
    const rec = await watcher.baseline(B.id);
    expect(rec?.baselined).toBe(false);
    expect(source.calls).toEqual([]);
  });

  it("alerts survive a notifier failure: the next pass sends them", async () => {
    let fail = true;
    const sent: string[] = [];
    watcher = new ReleaseWatcher({
      store,
      source,
      sink: {
        notify: async (d) => {
          if (fail) throw new Error("discord down");
          sent.push(...d.map((x) => x.release.id));
        }
      },
      freshPerMin: 60,
      now: () => now,
      random: () => 0.5
    });
    await followA();
    await watcher.tick();
    await advance();
    source.countsById.set(A.id, { albums: 1, singles: 2, compilations: 0 });
    source.latestById.get(A.id)!.singles.unshift(rel(3, "2026-11-27T00:00:00Z"));
    await watcher.tick(); // the notifier throws: nothing confirmed
    expect(sent).toEqual([]);
    fail = false;
    now = new Date(now.getTime() + 60_000);
    await watcher.tick(); // nothing new from the API; the pending alert goes out
    expect(sent).toEqual([rel(3, null).id]);
    now = new Date(now.getTime() + 60_000);
    await watcher.tick();
    expect(sent).toEqual([rel(3, null).id]); // and only once
  });

  it("re-tracks a followed artist whose tracking record went missing", async () => {
    await followA();
    await store.removeTracked(A.id); // e.g. a racing unfollow cleaned it up
    await watcher.tick();
    expect(await store.getTracked(A.id)).not.toBeNull();
  });

  it("errors back off that artist exponentially", async () => {
    await followA();
    source.failNext = new Error("boom");
    await watcher.tick();
    const rec = await store.getTracked(A.id);
    expect(rec!.failures).toBe(1);
    expect(rec!.nextCheckAt.getTime() - T0.getTime()).toBe(backoffMs(1));
  });

  it("artist without followers is untracked", async () => {
    await store.ensureTracked(A, now);
    await watcher.tick();
    expect(await store.getTracked(A.id)).toBeNull();
    expect(source.calls).toEqual([]);
  });

  it("stops claiming when the fresh budget is empty", async () => {
    watcher = new ReleaseWatcher({ store, source, sink: { notify: async () => {} }, freshPerMin: 1, now: () => now, random: () => 0.5 });
    await followA();
    await store.addFollow({ ownerType: "user", ownerId: "u1", artistId: B.id, artistName: B.name, artistImage: null, filters: { ...DEFAULT_FILTERS }, muted: false, createdBy: "u1" });
    await store.ensureTracked(B, now);
    source.countsById.set(B.id, { albums: 0, singles: 0, compilations: 0 });
    await watcher.tick();
    const checked = source.calls.filter((c) => c.startsWith("counts:"));
    expect(checked).toHaveLength(1);
    const tracked = await store.getTrackedMany([A.id, B.id]);
    expect(tracked.filter((t) => t.baselined)).toHaveLength(1);
  });

  it("schedules the next check at the cadence with jitter", async () => {
    await followA();
    await watcher.tick();
    const rec = await store.getTracked(A.id);
    expect(rec!.nextCheckAt.getTime() - T0.getTime()).toBe(30 * 60_000); // random 0.5 → ×1.0
  });

  it("baseline() works on demand and returns the record", async () => {
    await followA();
    const rec = await watcher.baseline(A.id);
    expect(rec?.baselined).toBe(true);
    expect(rec?.latest?.id).toBe(rel(2, null).id);
  });
});
