import type { Client } from "discord.js";
import { localeForGuild } from "../../utils/guildLocale";
import { isPrimary } from "../../utils/instance";
import { createReleaseSource, type ReleaseSource } from "./api";
import { createDiscordTransport } from "./discordTransport";
import { FollowService } from "./follows";
import { createMongoJobQueue, feedTestFor, pushTestFor, ReleaseJobRunner } from "./jobs";
import { createMongoReleaseStore } from "./mongoStore";
import { ReleaseNotifier, type ReleaseTransport } from "./notifier";
import { createPushSender, type PushSender } from "./push";
import type { ReleaseStore } from "./types";
import { ReleaseWatcher } from "./watcher";

export interface ReleaseRuntime {
  store: ReleaseStore;
  source: ReleaseSource;
  follows: FollowService;
  /** Null until startReleases ran (primary only). */
  watcher: ReleaseWatcher | null;
  notifier: ReleaseNotifier | null;
  transport: ReleaseTransport | null;
  push: PushSender | null;
}

let runtime: ReleaseRuntime | null = null;
let jobs: ReleaseJobRunner | null = null;

/** The release alert singletons (store, API, follows); the watcher is only set on the primary. */
export function releases(): ReleaseRuntime {
  if (runtime) return runtime;
  const store = createMongoReleaseStore();
  const source = createReleaseSource();
  const rt: ReleaseRuntime = {
    store,
    source,
    follows: new FollowService({ store, source, baseline: async (artistId) => (rt.watcher ? rt.watcher.baseline(artistId) : null) }),
    watcher: null,
    notifier: null,
    transport: null,
    push: null
  };
  runtime = rt;
  return rt;
}

function freshPerMin(): number {
  const value = Number(process.env.RELEASES_FRESH_CALLS_PER_MIN);
  return Number.isFinite(value) && value > 0 ? value : 6;
}

/** Start the watcher, notifier and dashboard job runner (primary only; RELEASES_ENABLED=0 turns it off). */
export function startReleases(client: Client): void {
  if (!isPrimary) return;
  if (process.env.RELEASES_ENABLED === "0") {
    console.log("[Releases] Disabled by RELEASES_ENABLED=0");
    return;
  }
  const rt = releases();
  if (rt.watcher) return;
  rt.push = createPushSender();
  rt.transport = createDiscordTransport(client, {
    push: rt.push,
    guildLocale: async (guildId) => localeForGuild(client.guilds.cache.get(guildId) ?? null)
  });
  rt.notifier = new ReleaseNotifier({ store: rt.store, transport: rt.transport });
  rt.watcher = new ReleaseWatcher({ store: rt.store, source: rt.source, sink: rt.notifier, freshPerMin: freshPerMin() });
  rt.watcher.start();

  jobs = new ReleaseJobRunner({ queue: createMongoJobQueue(), runFeedTest, runPushTest });
  jobs.start();
  console.log(`[Releases] ✅ Watcher started (${freshPerMin()} fresh calls/min, web push ${rt.push ? "on" : "off: no VAPID keys"})`);
}

export function stopReleases(): void {
  runtime?.watcher?.stop();
  jobs?.stop();
}

/** Preview card in the server's feed channel: "sent", a FeedErrorCode, "no_channel" or "not_running". */
export async function runFeedTest(guildId: string, _userId: string): Promise<string> {
  const rt = releases();
  if (!rt.transport) return "not_running";
  return feedTestFor({ store: rt.store, transport: rt.transport }, guildId);
}

/** Test notification to the user's browsers: "sent:<n>", "none" or "unconfigured". */
export async function runPushTest(userId: string): Promise<string> {
  const rt = releases();
  return pushTestFor({ store: rt.store, push: rt.push ?? createPushSender() }, userId);
}
