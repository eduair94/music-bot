import { ReleaseJobModel } from "../../models/Releases";
import { SITE_URL } from "../../shared/links";
import { MAX_PUSH_SUBSCRIPTIONS } from "../../shared/releases";
import type { ChannelResult, PushPayload, ReleaseTransport } from "./notifier";
import type { PushSender } from "./push";
import type { ReleaseRecord, ReleaseStore } from "./types";

/** A test send the dashboard asked for (collection `releasejobs`, TTL 5 min). */
export interface ReleaseJob {
  id: string;
  kind: "feed_test" | "push_test";
  guildId: string | null;
  userId: string;
}

export interface JobQueue {
  /** Pending jobs, flipped to processing (each claimed once). */
  claimPending(limit: number): Promise<ReleaseJob[]>;
  finish(id: string, ok: boolean, text: string): Promise<void>;
}

export function createMongoJobQueue(): JobQueue {
  return {
    async claimPending(limit) {
      const out: ReleaseJob[] = [];
      for (let i = 0; i < limit; i++) {
        const doc = await ReleaseJobModel.findOneAndUpdate({ status: "pending" }, { $set: { status: "processing" } }, { sort: { createdAt: 1 }, returnDocument: "after" }).lean<any>();
        if (!doc) break;
        out.push({ id: String(doc._id), kind: doc.kind, guildId: doc.guildId ?? null, userId: doc.userId });
      }
      return out;
    },
    async finish(id, ok, text) {
      await ReleaseJobModel.updateOne({ _id: id }, { $set: ok ? { status: "completed", result: text } : { status: "failed", error: text } });
    }
  };
}

export class ReleaseJobRunner {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly deps: {
      queue: JobQueue;
      runFeedTest(guildId: string, userId: string): Promise<string>;
      runPushTest(userId: string): Promise<string>;
      pollMs?: number;
    }
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runOnce().catch(() => {}), this.deps.pollMs ?? 2000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runOnce(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const jobs = await this.deps.queue.claimPending(5);
      for (const job of jobs) {
        try {
          if (job.kind === "push_test") await this.deps.queue.finish(job.id, true, await this.deps.runPushTest(job.userId));
          else if (job.kind === "feed_test" && job.guildId) await this.deps.queue.finish(job.id, true, await this.deps.runFeedTest(job.guildId, job.userId));
          else await this.deps.queue.finish(job.id, false, "unknown_kind");
        } catch (error) {
          await this.deps.queue.finish(job.id, false, (error as Error)?.message ?? String(error)).catch(() => {});
        }
      }
      return jobs.length;
    } finally {
      this.busy = false;
    }
  }
}

const SAMPLE: ReleaseRecord = {
  id: "0".repeat(22),
  name: "Release alerts are set up",
  type: "SINGLE",
  date: null,
  precision: null,
  cover: { small: null, medium: null, large: null },
  url: `${SITE_URL}/releases`,
  trackCount: null,
  artists: [{ id: "0".repeat(22), name: "Bypass" }],
  kind: "release",
  artistIds: [],
  variants: 0,
  detectedAt: new Date(0)
};

/** Post a preview card to the server's feed channel: its newest followed release, or a sample. */
export async function feedTestFor(deps: { store: ReleaseStore; transport: ReleaseTransport }, guildId: string): Promise<ChannelResult | "no_channel"> {
  const { store, transport } = deps;
  const feed = await store.getFeed(guildId);
  if (!feed?.channelId) return "no_channel";
  const follows = await store.listFollows("guild", guildId);
  const tracked = await store.getTrackedMany(follows.map((f) => f.artistId));
  const newest = tracked
    .filter((t) => t.latest?.date)
    .sort((a, b) => Date.parse(b.latest!.date!) - Date.parse(a.latest!.date!))[0];
  const card: ReleaseRecord = newest?.latest
    ? {
        ...newest.latest,
        artists: newest.latest.artists.length ? newest.latest.artists : [{ id: newest.artistId, name: newest.name }],
        kind: "release",
        artistIds: [newest.artistId],
        variants: 0,
        detectedAt: new Date()
      }
    : SAMPLE;
  const result = await transport.sendChannel({ ...feed, enabled: true }, [card]);
  if (result === "sent") await store.upsertFeed(guildId, { lastError: null });
  else if (result !== "failed") await store.upsertFeed(guildId, { lastError: { code: result, at: new Date() } });
  return result;
}

const TEST_PUSH: PushPayload = {
  title: "Bypass release alerts",
  body: "Browser alerts are on. New music from artists you follow shows up here.",
  icon: null,
  url: `${SITE_URL}/releases`,
  tag: "release-test"
};

/** Send a test notification to each of the user's browsers. */
export async function pushTestFor(deps: { store: ReleaseStore; push: PushSender | null }, userId: string): Promise<string> {
  const { store, push } = deps;
  if (!push) return "unconfigured";
  const subs = (await store.pushSubscriptions(userId)).slice(0, MAX_PUSH_SUBSCRIPTIONS);
  if (subs.length === 0) return "none";
  let sent = 0;
  for (const sub of subs) {
    const result = await push(sub, TEST_PUSH);
    if (result === "sent") {
      sent++;
      await store.markPushSuccess(sub.endpoint);
    } else if (result === "gone") {
      await store.removePushSubscription(sub.endpoint);
    }
  }
  return `sent:${sent}`;
}
