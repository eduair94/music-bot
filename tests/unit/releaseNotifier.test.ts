import { beforeEach, describe, expect, it } from "vitest";
import { pushPayloadFor, ReleaseNotifier } from "../../services/releases/notifier";
import type { ReleaseRecord } from "../../services/releases/types";
import { releaseRecordFor, type DetectedRelease } from "../../services/releases/watcher";
import { DEFAULT_FILTERS, type ReleaseFilters, type ReleaseSummary } from "../../shared/releases";
import { FakeTransport } from "./helpers/fakeTransport";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

const A = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny" };
const B = { id: "06HL4z0CvFAxyc27GXpf02", name: "Taylor Swift" };
const NOW = new Date("2026-11-27T12:00:00Z");

const rel = (n: number, extra: Partial<ReleaseSummary> = {}): ReleaseSummary => ({
  id: String(n).padStart(22, "r"),
  name: `Release ${n}`,
  type: "SINGLE",
  date: "2026-11-27T00:00:00Z",
  precision: "DAY",
  cover: { small: null, medium: `https://i.scdn.co/image/${n}`, large: null },
  url: `https://open.spotify.com/album/${String(n).padStart(22, "r")}`,
  trackCount: 1,
  artists: [A],
  ...extra
});

const detected = (release: ReleaseSummary, artistId = A.id, kind: DetectedRelease["kind"] = "release"): DetectedRelease => ({ release, kind, artistId, variants: [] });

describe("ReleaseNotifier", () => {
  let store: MemoryReleaseStore;
  let transport: FakeTransport;
  let notifier: ReleaseNotifier;

  async function follow(ownerType: "user" | "guild", ownerId: string, artist: { id: string; name: string }, extra: { filters?: ReleaseFilters; muted?: boolean } = {}) {
    await store.addFollow({
      ownerType, ownerId, artistId: artist.id, artistName: artist.name, artistImage: null,
      filters: extra.filters ?? { ...DEFAULT_FILTERS }, muted: extra.muted ?? false, createdBy: "u1"
    });
  }

  /** What the watcher does before notifying. */
  async function stored(...items: DetectedRelease[]) {
    for (const d of items) await store.insertRelease(releaseRecordFor(d), NOW);
    return items;
  }

  beforeEach(async () => {
    store = new MemoryReleaseStore();
    transport = new FakeTransport();
    notifier = new ReleaseNotifier({ store, transport, now: () => NOW });
  });

  it("notifies a collab once per target", async () => {
    await follow("user", "u1", A);
    await follow("user", "u1", B);
    await follow("guild", "g1", A);
    await store.upsertFeed("g1", { channelId: "c1", enabled: true });
    const collab = rel(1, { artists: [A, B] });
    const summary = await notifier.notify(await stored(detected(collab, A.id)));
    expect(transport.dms).toHaveLength(1);
    expect(transport.dms[0].userId).toBe("u1");
    expect(transport.posts).toHaveLength(1);
    expect(transport.posts[0].feed.channelId).toBe("c1");
    expect(summary).toMatchObject({ users: 1, channels: 1 });
  });

  it("second notify of the same release sends nothing", async () => {
    await follow("user", "u1", A);
    const items = await stored(detected(rel(1)));
    await notifier.notify(items);
    await notifier.notify(items);
    expect(transport.dms).toHaveLength(1);
  });

  it("respects mute and filters", async () => {
    await follow("user", "u1", A, { muted: true });
    await follow("user", "u2", A, { filters: { ...DEFAULT_FILTERS, singles: false } });
    await follow("user", "u3", A);
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.dms.map((d) => d.userId)).toEqual(["u3"]);
  });

  it("features reach only followers who want features", async () => {
    await follow("user", "u1", A);
    await follow("user", "u2", A, { filters: { ...DEFAULT_FILTERS, features: true } });
    await notifier.notify(await stored(detected(rel(2, { artists: [B] }), A.id, "feature")));
    expect(transport.dms.map((d) => d.userId)).toEqual(["u2"]);
  });

  it("blocked DM sets dmBlockedAt and a later success clears it", async () => {
    await follow("user", "u1", A);
    transport.dmResult = () => "blocked";
    const summary = await notifier.notify(await stored(detected(rel(1))));
    expect(summary.dmBlocked).toBe(1);
    expect((await store.getPrefs("u1")).dmBlockedAt).toEqual(NOW);
    expect(store.deliveries[0].status.dm).toBe("blocked");
    transport.dmResult = () => "sent";
    await notifier.notify(await stored(detected(rel(2))));
    expect((await store.getPrefs("u1")).dmBlockedAt).toBeNull();
  });

  it("skips DMs when the user turned them off", async () => {
    await follow("user", "u1", A);
    await store.updatePrefs("u1", { dm: false });
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.dms).toHaveLength(0);
    expect(store.deliveries).toHaveLength(1); // still in the inbox
  });

  it("digest: 4 releases for one user become one DM, 3 stay separate", async () => {
    await follow("user", "u1", A);
    await notifier.notify(await stored(...[1, 2, 3, 4].map((n) => detected(rel(n)))));
    expect(transport.dms).toHaveLength(1);
    expect(transport.dms[0].releases).toHaveLength(4);
    transport.dms = [];
    await notifier.notify(await stored(...[5, 6, 7].map((n) => detected(rel(n)))));
    expect(transport.dms).toHaveLength(3);
  });

  it("push: sends to every subscription and removes gone ones", async () => {
    await follow("user", "u1", A);
    await store.updatePrefs("u1", { push: true });
    store.subs.push(
      { userId: "u1", endpoint: "https://push/1", keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 0 },
      { userId: "u1", endpoint: "https://push/2", keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 2 }
    );
    transport.pushResult = (sub) => (sub.endpoint.endsWith("2") ? "gone" : "sent");
    const summary = await notifier.notify(await stored(detected(rel(1))));
    expect(transport.pushes).toHaveLength(2);
    expect(store.subs.map((s) => s.endpoint)).toEqual(["https://push/1"]);
    expect(summary.pushSent).toBe(1);
    expect(store.deliveries[0].status.push).toBe(1);
  });

  it("records feed error and clears it on success", async () => {
    await follow("guild", "g1", A);
    await store.upsertFeed("g1", { channelId: "c1", enabled: true });
    transport.channelResult = () => "missing_send";
    const summary = await notifier.notify(await stored(detected(rel(1))));
    expect(summary.channelErrors).toBe(1);
    expect((await store.getFeed("g1"))!.lastError).toEqual({ code: "missing_send", at: NOW });
    transport.channelResult = () => "sent";
    await notifier.notify(await stored(detected(rel(2))));
    const feed = await store.getFeed("g1");
    expect(feed!.lastError).toBeNull();
    expect(feed!.lastPostAt).toEqual(NOW);
  });

  it("disabled or channel-less feeds are skipped", async () => {
    await follow("guild", "g1", A);
    await follow("guild", "g2", A);
    await store.upsertFeed("g1", { channelId: "c1", enabled: false });
    await store.upsertFeed("g2", { channelId: null, enabled: true });
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.posts).toHaveLength(0);
  });

  it("one failing recipient does not stop the others", async () => {
    await follow("user", "u1", A);
    await follow("user", "u2", A);
    transport.dmResult = (userId) => {
      if (userId === "u1") throw new Error("discord down");
      return "sent";
    };
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.dms.map((d) => d.userId).sort()).toEqual(["u1", "u2"]);
  });

  it("a feature reaches only followers of the featured artist who want features, once per person", async () => {
    await follow("user", "u1", B);
    await follow("user", "u1", A, { filters: { ...DEFAULT_FILTERS, features: true } });
    await follow("user", "u3", B, { filters: { ...DEFAULT_FILTERS, features: true } });
    await follow("user", "u4", A);
    await follow("user", "u5", A, { filters: { ...DEFAULT_FILTERS, features: true } });
    const own = rel(9, { artists: [B] });
    await notifier.notify(await stored(detected(own, B.id, "release")));
    await notifier.notify(await stored(detected({ ...own, artists: [B, A] }, A.id, "feature")));
    const count = (u: string) => transport.dms.filter((d) => d.userId === u).length;
    expect([count("u1"), count("u3"), count("u4"), count("u5")]).toEqual([1, 1, 0, 1]);
  });

  it("sends push to at most 10 browsers per user", async () => {
    await follow("user", "u1", A);
    await store.updatePrefs("u1", { push: true });
    for (let i = 0; i < 12; i++) store.subs.push({ userId: "u1", endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 0 });
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.pushes).toHaveLength(10);
  });

  it("passes the user's stored locale to DMs", async () => {
    await follow("user", "u1", A);
    await store.updatePrefs("u1", { locale: "es-ES" });
    await notifier.notify(await stored(detected(rel(1))));
    expect(transport.dms[0].locale).toBe("es-ES");
  });
});

describe("pushPayloadFor", () => {
  const record = (n: number, extra: Partial<ReleaseRecord> = {}): ReleaseRecord => ({
    ...rel(n), kind: "release", artistIds: [A.id], variants: 0, detectedAt: NOW, ...extra
  });

  it("describes one release", () => {
    expect(pushPayloadFor([record(1)])).toEqual({
      title: "New single · Bad Bunny",
      body: "Release 1",
      icon: "https://i.scdn.co/image/1",
      url: record(1).url,
      tag: `release:${record(1).id}`
    });
    expect(pushPayloadFor([record(2, { type: "ALBUM", kind: "prerelease" })]).title).toBe("Coming soon · Bad Bunny");
  });

  it("summarises several releases and links the inbox", () => {
    const payload = pushPayloadFor([record(1), record(2)]);
    expect(payload.title).toBe("2 new releases");
    expect(payload.body).toContain("Release 1");
    expect(payload.url).toBe("https://music-bot.checkleaked.com/releases");
  });
});
