import type { GuildQueue, Track } from "discord-player";
import type { Client, VoiceBasedChannel } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import { minuteBucket, msUntilNextSample, USAGE_SAMPLE_MS, utcDay } from "../../shared/usage";
import { DatabaseService } from "../database";
import { isAutoplayTrack } from "../autoplay";
import { DiscordPlayerService, isGuessGameQueue } from "../discordPlayer";
import { announceLevelUps, type LevelUp } from "./announce";
import { applyListenMinute, applyRequest, leadArtist } from "./logic";
import { writeProfile } from "./store";

/**
 * Listener levels: once a minute every bot (private ones too) pays 1 XP to
 * each person listening in a channel where it is playing, and a little when a
 * song someone requested starts. A Redis key per person and minute makes sure
 * two bots in one channel pay once. Never throws into bot code.
 */

const MINUTE_KEY_TTL_S = 180;
/** A member in the channel counts only if they can hear it. */
function listeners(channel: VoiceBasedChannel | null | undefined) {
  if (!channel) return [];
  return [...channel.members.values()].filter((m) => !m.user.bot && !m.voice.selfDeaf && !m.voice.serverDeaf);
}

function trackKey(track: Track | null | undefined): string | null {
  return track ? track.id || track.url || `${track.author}:${track.title}` : null;
}

let lastWarn = 0;
function warn(scope: string, error: unknown): void {
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn(`[Levels] ${scope} failed:`, (error as Error)?.message ?? error);
}

export class LevelTracker {
  private static instance: LevelTracker;
  private client: Client | null = null;
  private timer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  /** The song each person heard at the last sample, to count songs heard. */
  private lastTrack = new Map<string, string>();

  public static getInstance(): LevelTracker {
    if (!this.instance) this.instance = new LevelTracker();
    return this.instance;
  }

  public start(client: Client): void {
    if (this.client) return;
    this.client = client;
    this.startTimer = setTimeout(() => {
      void this.sample();
      this.timer = setInterval(() => void this.sample(), USAGE_SAMPLE_MS);
      this.timer.unref?.();
    }, msUntilNextSample(Date.now()) + 2_000);
    this.startTimer.unref?.();
    const player = DiscordPlayerService.getInstance().getPlayer();
    player?.events.on("playerStart", (queue, track) => void this.onSongStart(queue, track));
    console.log("[Levels] ✅ Listening XP started");
  }

  public stop(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  /** Claims each person's minute fleet-wide; returns the ids this bot may pay. */
  private async claimMinute(userIds: string[], now: number): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const bucket = minuteBucket(now);
    const p = getRedis().pipeline();
    for (const id of userIds) p.set(`levels:min:${id}:${bucket}`, "1", "EX", MINUTE_KEY_TTL_S, "NX");
    const results = (await p.exec()) ?? [];
    return new Set(userIds.filter((_, i) => results[i]?.[1] === "OK"));
  }

  public async sample(now = Date.now()): Promise<void> {
    if (!this.client?.isReady() || !DatabaseService.getInstance().isReady()) return;
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return;
    try {
      const day = utcDay(now);
      const sessions: Array<{ queue: GuildQueue; members: ReturnType<typeof listeners> }> = [];
      for (const queue of player.nodes.cache.values()) {
        if (!queue || queue.deleted || !queue.connection || !queue.node.isPlaying()) continue;
        const members = listeners(queue.channel);
        if (members.length) sessions.push({ queue, members });
      }
      const claimed = await this.claimMinute(
        sessions.flatMap((s) => s.members.map((m) => m.id)),
        now
      );

      for (const { queue, members } of sessions) {
        const guess = isGuessGameQueue(queue);
        const track = guess ? null : queue.currentTrack;
        const key = trackKey(track);
        const artist = track ? leadArtist(track.author) : null;
        const ups: LevelUp[] = [];
        for (const member of members) {
          if (!claimed.has(member.id)) continue;
          const newSong = Boolean(key) && this.lastTrack.get(member.id) !== key;
          if (key) this.lastTrack.set(member.id, key);
          const award = await writeProfile({
            userId: member.id,
            username: member.user.username,
            guildId: queue.guild.id,
            day,
            update: (stats) => applyListenMinute(stats, { artist, newSong }, day)
          }).catch((error: unknown) => (warn("listening minute", error), null));
          if (award && award.levelAfter > award.levelBefore) {
            ups.push({ userId: member.id, name: member.displayName, from: award.levelBefore, to: award.levelAfter });
          }
        }
        if (ups.length) {
          console.log(`[Levels] ${queue.guild.id}: ${ups.map((u) => `${u.userId} ${u.from}->${u.to}`).join(", ")}`);
          void announceLevelUps(queue, ups);
        }
      }
      // Forget people who left, so the map stays small.
      const present = new Set(sessions.flatMap((s) => s.members.map((m) => m.id)));
      for (const id of this.lastTrack.keys()) if (!present.has(id)) this.lastTrack.delete(id);
    } catch (error) {
      warn("sample", error);
    }
  }

  private async onSongStart(queue: GuildQueue, track: Track): Promise<void> {
    try {
      const requester = track.requestedBy;
      // Autoplay and radio picks keep a requester but nobody asked for them.
      if (!requester || requester.bot || isAutoplayTrack(track) || isGuessGameQueue(queue) || !DatabaseService.getInstance().isReady()) return;
      const day = utcDay(Date.now());
      const award = await writeProfile({
        userId: requester.id,
        username: requester.username,
        guildId: queue.guild.id,
        day,
        update: (stats) => applyRequest(stats, day)
      });
      if (award && award.levelAfter > award.levelBefore) {
        const member = queue.guild.members.cache.get(requester.id);
        void announceLevelUps(queue, [
          { userId: requester.id, name: member?.displayName ?? requester.username, from: award.levelBefore, to: award.levelAfter }
        ]);
      }
    } catch (error) {
      warn("song request", error);
    }
  }
}
