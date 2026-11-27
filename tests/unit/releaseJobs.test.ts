import { describe, expect, it } from "vitest";
import { feedTestFor, pushTestFor, ReleaseJobRunner, type JobQueue, type ReleaseJob } from "../../services/releases/jobs";
import { DEFAULT_FILTERS } from "../../shared/releases";
import { FakeTransport } from "./helpers/fakeTransport";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

class MemoryQueue implements JobQueue {
  jobs: (ReleaseJob & { status: string; result?: string; error?: string })[] = [];
  async claimPending(limit: number) {
    const pending = this.jobs.filter((j) => j.status === "pending").slice(0, limit);
    for (const j of pending) j.status = "processing";
    return pending.map(({ id, kind, guildId, userId }) => ({ id, kind, guildId, userId }));
  }
  async finish(id: string, ok: boolean, text: string) {
    const job = this.jobs.find((j) => j.id === id)!;
    job.status = ok ? "completed" : "failed";
    if (ok) job.result = text;
    else job.error = text;
  }
}

describe("ReleaseJobRunner", () => {
  it("completes a push_test job and fails an unknown kind", async () => {
    const queue = new MemoryQueue();
    queue.jobs.push(
      { id: "1", kind: "push_test", guildId: null, userId: "u1", status: "pending" },
      { id: "2", kind: "nope" as any, guildId: null, userId: "u1", status: "pending" },
      { id: "3", kind: "feed_test", guildId: "g1", userId: "u1", status: "pending" }
    );
    const runner = new ReleaseJobRunner({
      queue,
      runFeedTest: async (guildId) => `posted:${guildId}`,
      runPushTest: async (userId) => `sent:1:${userId}`
    });
    expect(await runner.runOnce()).toBe(3);
    expect(queue.jobs.map((j) => [j.status, j.result ?? j.error])).toEqual([
      ["completed", "sent:1:u1"],
      ["failed", "unknown_kind"],
      ["completed", "posted:g1"]
    ]);
  });

  it("marks a job failed when its handler throws", async () => {
    const queue = new MemoryQueue();
    queue.jobs.push({ id: "1", kind: "feed_test", guildId: "g1", userId: "u1", status: "pending" });
    const runner = new ReleaseJobRunner({ queue, runFeedTest: async () => { throw new Error("boom"); }, runPushTest: async () => "" });
    await runner.runOnce();
    expect(queue.jobs[0]).toMatchObject({ status: "failed", error: "boom" });
  });
});

describe("feedTestFor", () => {
  it("reports no_channel, then posts the feed's latest release", async () => {
    const store = new MemoryReleaseStore();
    const transport = new FakeTransport();
    expect(await feedTestFor({ store, transport }, "g1")).toBe("no_channel");
    await store.upsertFeed("g1", { channelId: "c1", enabled: true });
    expect(await feedTestFor({ store, transport }, "g1")).toBe("sent");
    expect(transport.posts[0].releases[0].name).toBeTruthy(); // a sample card when the feed follows nobody
    const A = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", image: null, verified: true };
    await store.addFollow({ ownerType: "guild", ownerId: "g1", artistId: A.id, artistName: A.name, artistImage: null, filters: DEFAULT_FILTERS, muted: false, createdBy: "u1" });
    const tracked = await store.ensureTracked(A, new Date());
    await store.saveTracked({
      ...tracked,
      latest: { id: "r".repeat(22), name: "Hit", type: "SINGLE", date: "2026-11-20", precision: "DAY", cover: { small: null, medium: null, large: null }, url: "https://open.spotify.com/album/x", trackCount: 1, artists: [] }
    });
    transport.channelResult = () => "missing_send";
    expect(await feedTestFor({ store, transport }, "g1")).toBe("missing_send");
    expect(transport.posts[1].releases[0]).toMatchObject({ name: "Hit", artists: [{ id: A.id, name: A.name }] });
  });
});

describe("pushTestFor", () => {
  it("reports unconfigured, none, then counts sent pushes and drops gone ones", async () => {
    const store = new MemoryReleaseStore();
    expect(await pushTestFor({ store, push: null }, "u1")).toBe("unconfigured");
    const push = async (sub: { endpoint: string }) => (sub.endpoint.endsWith("2") ? ("gone" as const) : ("sent" as const));
    expect(await pushTestFor({ store, push }, "u1")).toBe("none");
    store.subs.push(
      { userId: "u1", endpoint: "https://p/1", keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 0 },
      { userId: "u1", endpoint: "https://p/2", keys: { p256dh: "k", auth: "a" }, userAgent: null, failures: 0 }
    );
    expect(await pushTestFor({ store, push }, "u1")).toBe("sent:1");
    expect(store.subs).toHaveLength(1);
  });
});
