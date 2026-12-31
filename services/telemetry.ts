import { Client, version as discordJsVersion } from "discord.js";
import { performance } from "perf_hooks";
import { BotEvent as BotEventModel } from "../models/BotEvent";
import { GuildData, isRedisAvailable, setBotStatus, syncBotGuildsWithData, syncInstanceGuilds } from "../shared/services/redis";
import type { BotEvent, ErrorScope, IBotHeartbeat } from "../shared/types";
import { INSTANCE, isLinked, isPrimary } from "../utils/instance";
import { DatabaseService } from "./database";
import { DiscordPlayerService } from "./discordPlayer";
import { PatreonService } from "./patreon";
import { errorMessage } from "./telemetry/events";
import { buildHeartbeat, cpuPercent, memoryLine } from "./telemetry/heartbeat";
import { recordUsageEvent, UsageTracker } from "./usage/tracker";
import { checkYtDlpVersion, installedYtDlp } from "./ytdlpUpdater";

const HEARTBEAT_MS = 20_000;
/** Redis keeps only the last heartbeat: the log line is what shows memory growing over a day. */
const MEMORY_LOG_MS = 60 * 60_000;

/**
 * Publish which servers this instance is in: every instance keeps its own
 * `bot:guilds:<n>` set; only the primary writes the legacy `bot:guilds` set
 * and the per-guild metadata (`bot:guild:<id>`).
 */
export async function syncGuildPresence(client: Client): Promise<number> {
  // A private bot never appears in Bypass's guild lists.
  if (isLinked) return client.guilds.cache.size;
  const guilds = collectGuildData(client);
  if (isPrimary) await syncBotGuildsWithData(guilds);
  await syncInstanceGuilds(INSTANCE, guilds.map((g) => g.id));
  return guilds.length;
}

/** Snapshot of guild data the dashboard reads from Redis (`bot:guild:<id>`). */
export function collectGuildData(client: Client): GuildData[] {
  return client.guilds.cache.map((g) => ({
    id: g.id,
    name: g.name,
    icon: g.icon,
    memberCount: g.memberCount,
    ownerId: g.ownerId,
    joinedAt: g.joinedTimestamp || Date.now()
  }));
}

function readVersion(candidates: string[]): string {
  for (const c of candidates) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const v = require(c)?.version;
      if (typeof v === "string") return v;
    } catch {
      // try next candidate
    }
  }
  return "unknown";
}

/**
 * TelemetryService — heartbeat to Redis every 20 s and fire-and-forget event
 * writes to Mongo. Never throws into bot code paths.
 */
export class TelemetryService {
  private static instance: TelemetryService;
  private client: Client | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly startedAt = new Date();
  private lastCpu = process.cpuUsage();
  private lastTick = Date.now();
  private lastMemoryLog = 0;
  private loopAtLastLog = performance.eventLoopUtilization();
  private lastError: IBotHeartbeat["lastError"];
  private lastRecordFailureLog = 0;
  private readonly botVersion = readVersion(["../package.json", "../../package.json"]);
  private readonly discordPlayerVersion = readVersion(["discord-player/package.json"]);

  private constructor() {}

  public static getInstance(): TelemetryService {
    if (!this.instance) this.instance = new TelemetryService();
    return this.instance;
  }

  public start(client: Client): void {
    // Private bots publish no heartbeat: the admin console tracks Bypass's own processes.
    if (isLinked) return;
    this.client = client;
    void checkYtDlpVersion();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), HEARTBEAT_MS);
    this.timer.unref?.();
    console.log("[Telemetry] ✅ Heartbeat started");
    UsageTracker.getInstance().start(client);
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Publish an explicit offline status (gateway closed / session invalidated). Never throws. */
  public async markOffline(reason: string): Promise<void> {
    if (isLinked) return;
    try {
      await setBotStatus({ online: false, reason, ts: new Date().toISOString() }, INSTANCE);
    } catch (error) {
      console.error("[Telemetry] markOffline failed:", errorMessage(error));
    }
  }

  /** Remember the last error so the next heartbeat surfaces it. */
  private errorListeners: ((scope: ErrorScope, error: unknown) => void)[] = [];

  /** Subscribe to every noted error (used to mirror errors to the support server). */
  public onError(listener: (scope: ErrorScope, error: unknown) => void): void {
    this.errorListeners.push(listener);
  }

  public noteError(scope: ErrorScope, error: unknown): void {
    this.lastError = {
      ts: new Date().toISOString(),
      scope,
      message: (errorMessage(error) ?? "Unknown error").slice(0, 200)
    };
    for (const listener of this.errorListeners) {
      try {
        listener(scope, error);
      } catch {
        // listeners must never break error handling
      }
    }
  }

  /** Fire-and-forget event write. Drops silently when Mongo is not ready. */
  public record(event: BotEvent): void {
    if (isLinked) return;
    // Daily actives live in Redis, so they keep counting while Mongo is down.
    recordUsageEvent(event);
    if (!DatabaseService.getInstance().isReady()) return;
    BotEventModel.create(event).then(
      () => undefined,
      (err: unknown) => {
        const now = Date.now();
        if (now - this.lastRecordFailureLog > 60_000) {
          this.lastRecordFailureLog = now;
          console.error("[Telemetry] Event write failed:", errorMessage(err));
        }
      }
    );
  }

  /** Re-publish guild data and a heartbeat (used by the dashboard `admin_resync` action). */
  public async resyncNow(): Promise<{ guilds: number }> {
    if (!this.client) throw new Error("Telemetry not started");
    const guilds = await syncGuildPresence(this.client);
    await this.tick();
    return { guilds };
  }

  public async tick(): Promise<void> {
    const client = this.client;
    // Never advertise "online" while the gateway is down; the status key then
    // simply expires (or carries the markOffline payload) and the dashboard
    // shows the bot as offline.
    if (!client?.user || !client.isReady()) return;
    try {
      if (!(await isRedisAvailable())) return;
      const now = Date.now();
      const cpu = process.cpuUsage();
      const pct = cpuPercent(this.lastCpu, cpu, now - this.lastTick);
      this.lastCpu = cpu;
      this.lastTick = now;
      const mem = process.memoryUsage();
      const hb = buildHeartbeat({
        id: client.user.id,
        username: client.user.username,
        avatar: client.user.avatar,
        startedAt: this.startedAt,
        now: new Date(now),
        guildCount: client.guilds.cache.size,
        memberCount: client.guilds.cache.reduce((sum, g) => sum + (g.memberCount || 0), 0),
        wsPing: client.ws.ping,
        wsStatus: client.ws.status,
        queues: this.queueStats(),
        memory: mem,
        cpuPercent: pct,
        node: process.version,
        platform: process.platform,
        pid: process.pid,
        versions: {
          bot: this.botVersion,
          discordJs: discordJsVersion,
          discordPlayer: this.discordPlayerVersion,
          ytDlp: installedYtDlp()
        },
        services: {
          mongo: DatabaseService.getInstance().isReady(),
          patreon: PatreonService.getInstance().isConfigured(),
          debugPanel: !!process.env.DEBUG_TOKEN
        },
        lastError: this.lastError
      });
      if (now - this.lastMemoryLog >= MEMORY_LOG_MS) {
        this.lastMemoryLog = now;
        const loop = performance.eventLoopUtilization();
        console.log(memoryLine(mem, hb.uptimeSec, hb.queues, performance.eventLoopUtilization(loop, this.loopAtLastLog).utilization));
        this.loopAtLastLog = loop;
      }
      await setBotStatus(hb, INSTANCE);
    } catch (error) {
      console.error("[Telemetry] Heartbeat failed:", errorMessage(error));
    }
  }

  private queueStats(): IBotHeartbeat["queues"] {
    const stats = { total: 0, playing: 0, paused: 0, voiceConnections: 0, listeners: 0 };
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return stats;
    for (const q of player.nodes.cache.values()) {
      if (!q || q.deleted) continue;
      stats.total++;
      if (q.node.isPlaying()) {
        stats.playing++;
        stats.listeners += q.channel ? q.channel.members.filter((m) => !m.user.bot).size : 0;
      }
      if (q.node.isPaused()) stats.paused++;
      if (q.connection) stats.voiceConnections++;
    }
    return stats;
  }
}
