import { createHash } from "node:crypto";
import type { Client } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import type { BotEvent } from "../../shared/types";
import {
  minuteBucket,
  msUntilNextSample,
  newSessions,
  PEAK_SCRIPT,
  summarizeVoice,
  USAGE_DAY_TTL_S,
  USAGE_MINUTE_TTL_S,
  USAGE_SAMPLE_MS,
  usageKeys,
  utcDay,
  type VoiceSampleInput
} from "../../shared/usage";
import { INSTANCE, isLinked } from "../../utils/instance";
import { DiscordPlayerService } from "../discordPlayer";

/**
 * Usage tracker (every Bypass instance, never a private bot): once a minute it
 * counts the voice channels this instance is playing in and the people in
 * them, and it turns command and song-start events into daily actives. All
 * writes go to Redis (see shared/usage.ts); the primary rolls them into
 * `metricssnapshots` (services/usage/rollup.ts). Never throws into bot code.
 */

/**
 * User ids are stored hashed: the sets only need to count distinct people.
 * Changing USAGE_SALT mid-month double-counts monthly actives, so set it once
 * or leave the default.
 */
const SALT = process.env.USAGE_SALT?.trim() || "bypass-usage-v1";

export function hashUser(id: string): string {
  return createHash("sha256").update(`${SALT}:${id}`).digest("hex").slice(0, 16);
}

/** Redis key: ISO time the tracker first ran anywhere in the fleet (set once, never expires). */
export const USAGE_LIVE_SINCE_KEY = "usage:liveSince";

let lastWarn = 0;
function warn(scope: string, error: unknown): void {
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn(`[Usage] ${scope} failed:`, (error as Error)?.message ?? error);
}

export class UsageTracker {
  private static instance: UsageTracker;
  private client: Client | null = null;
  private timer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  /** `guildId:channelId` playing at the previous sample. */
  private previous = new Set<string>();

  private constructor() {}

  public static getInstance(): UsageTracker {
    if (!this.instance) this.instance = new UsageTracker();
    return this.instance;
  }

  public start(client: Client): void {
    if (isLinked || this.client) return;
    this.client = client;
    void getRedis()
      .set(USAGE_LIVE_SINCE_KEY, new Date().toISOString(), "NX")
      .catch((error: unknown) => warn("live-since marker", error));
    // Every instance samples at the same second of the minute, so the fleet's counts share a bucket.
    this.startTimer = setTimeout(() => {
      void this.sample();
      this.timer = setInterval(() => void this.sample(), USAGE_SAMPLE_MS);
      this.timer.unref?.();
    }, msUntilNextSample(Date.now()));
    this.startTimer.unref?.();
    console.log("[Usage] ✅ Voice and activity tracking started");
  }

  public stop(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  /** This instance's voice connections, as plain data. */
  private connections(): VoiceSampleInput[] {
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return [];
    const out: VoiceSampleInput[] = [];
    for (const queue of player.nodes.cache.values()) {
      if (!queue || queue.deleted || !queue.connection) continue;
      const channel = queue.channel;
      out.push({
        guildId: queue.guild.id,
        channelId: channel?.id ?? null,
        playing: queue.node.isPlaying(),
        listenerIds: channel ? [...channel.members.filter((m) => !m.user.bot).keys()] : []
      });
    }
    return out;
  }

  public async sample(now = Date.now()): Promise<void> {
    if (!this.client?.isReady()) return;
    try {
      const voice = summarizeVoice(this.connections());
      const sessions = newSessions(this.previous, voice.channelKeys);
      this.previous = new Set(voice.channelKeys);

      const day = utcDay(now);
      const redis = getRedis();
      const p = redis.pipeline();
      if (voice.guildIds.length) {
        p.sadd(usageKeys.set(day, "guilds"), ...voice.guildIds);
        p.expire(usageKeys.set(day, "guilds"), USAGE_DAY_TTL_S);
      }
      if (voice.listenerIds.length) {
        const hashed = voice.listenerIds.map(hashUser);
        for (const kind of ["listeners", "users"] as const) {
          p.sadd(usageKeys.set(day, kind), ...hashed);
          p.expire(usageKeys.set(day, kind), USAGE_DAY_TTL_S);
        }
      }
      if (voice.voiceChannels > 0) {
        for (const key of [usageKeys.day(day), usageKeys.totals]) {
          p.hincrby(key, "listeningMinutes", voice.listeners);
          p.hincrby(key, "voiceMinutes", voice.voiceChannels);
          if (sessions) p.hincrby(key, "voiceSessions", sessions);
        }
        p.expire(usageKeys.day(day), USAGE_DAY_TTL_S);
      }
      // Always report, zeros included, so the fleet sum for this minute is right.
      p.eval(
        PEAK_SCRIPT,
        3,
        usageKeys.minute(minuteBucket(now)),
        usageKeys.day(day),
        usageKeys.peak,
        INSTANCE,
        voice.voiceChannels,
        voice.listeners,
        USAGE_MINUTE_TTL_S,
        USAGE_DAY_TTL_S,
        new Date(now).toISOString()
      );
      await p.exec();
    } catch (error) {
      warn("voice sample", error);
    }
  }
}

/**
 * A command or a song start makes its server and person active for the day.
 * Called from TelemetryService.record for every event; fire-and-forget.
 */
export function recordUsageEvent(event: BotEvent, now = Date.now()): void {
  if (isLinked) return;
  const day = utcDay(now);
  try {
    const redis = getRedis();
    const p = redis.pipeline();
    const addTo = (kind: "guilds" | "users" | "commandUsers", member: string) => {
      p.sadd(usageKeys.set(day, kind), member);
      p.expire(usageKeys.set(day, kind), USAGE_DAY_TTL_S);
    };
    if (event.kind === "command") {
      if (event.guildId) addTo("guilds", event.guildId);
      if (event.userId) {
        const user = hashUser(event.userId);
        addTo("commandUsers", user);
        addTo("users", user);
      }
    } else if (event.kind === "track" && event.event === "start") {
      if (event.guildId) addTo("guilds", event.guildId);
      if (event.requestedById) addTo("users", hashUser(event.requestedById));
      p.hincrby(usageKeys.day(day), "plays", 1);
      p.expire(usageKeys.day(day), USAGE_DAY_TTL_S);
      p.hincrby(usageKeys.totals, "plays", 1);
    } else {
      return;
    }
    p.exec().catch((error: unknown) => warn("activity event", error));
  } catch (error) {
    warn("activity event", error);
  }
}
