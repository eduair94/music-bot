import type { GuildQueue, Track } from "discord-player";
import type { Client, VoiceBasedChannel } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import { minuteBucket, msUntilNextSample, USAGE_SAMPLE_MS, utcDay } from "../../shared/usage";
import { emitActivity } from "../../structs/activityEvents";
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
/** How long the last song heard is remembered (a short break keeps the same song from counting twice). */
const TRACK_KEY_TTL_S = 15 * 60;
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
  /** The last song start that paid request XP per server, so a looped song pays once. */
  private lastStart = new Map<string, string>();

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

  /**
   * Which claimed people hear a different song than at their last paid minute.
   * Kept in Redis, so it stays right when the bot that wins the minute changes.
   */
  private async newSongs(heard: Array<{ id: string; key: string }>): Promise<Set<string>> {
    if (heard.length === 0) return new Set();
    const p = getRedis().pipeline();
    for (const { id, key } of heard) {
      p.getset(`levels:track:${id}`, key);
      p.expire(`levels:track:${id}`, TRACK_KEY_TTL_S);
    }
    const results = (await p.exec()) ?? [];
    return new Set(heard.filter((h, i) => results[i * 2]?.[1] !== h.key).map((h) => h.id));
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

      const songOf = (queue: GuildQueue) => (isGuessGameQueue(queue) ? null : queue.currentTrack);
      const fresh = await this.newSongs(
        sessions.flatMap(({ queue, members }) => {
          const key = trackKey(songOf(queue));
          return key ? members.filter((m) => claimed.has(m.id)).map((m) => ({ id: m.id, key })) : [];
        })
      );

      for (const { queue, members } of sessions) {
        const track = songOf(queue);
        const artist = track ? leadArtist(track.author) : null;
        const paid = members.filter((m) => claimed.has(m.id));
        if (paid.length) {
          emitActivity("listenMinute", { guildId: queue.guild.id, channelId: queue.channel?.id ?? null, at: now, artist, userIds: paid.map((m) => m.id) });
        }
        const ups: LevelUp[] = [];
        for (const member of paid) {
          const newSong = fresh.has(member.id);
          const award = await writeProfile({
            userId: member.id,
            username: member.user.username,
            guildId: queue.guild.id,
            day,
            update: (stats, who) => applyListenMinute(stats, { artist, newSong }, day, who?.crew)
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
    } catch (error) {
      warn("sample", error);
    }
  }

  private async onSongStart(queue: GuildQueue, track: Track): Promise<void> {
    try {
      const requester = track.requestedBy;
      // Autoplay and radio picks keep a requester but nobody asked for them.
      if (!requester || requester.bot || isAutoplayTrack(track) || isGuessGameQueue(queue) || !DatabaseService.getInstance().isReady()) return;
      // Loop mode starts the same song again and again: it pays once.
      const key = trackKey(track) ?? "";
      if (this.lastStart.get(queue.guild.id) === key) return;
      this.lastStart.set(queue.guild.id, key);
      emitActivity("songRequested", { userId: requester.id, guildId: queue.guild.id });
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
