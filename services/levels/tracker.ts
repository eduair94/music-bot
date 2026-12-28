import type { GuildQueue, Track } from "discord-player";
import type { Client, VoiceBasedChannel } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import { minuteBucket, msUntilNextSample, USAGE_SAMPLE_MS, utcDay } from "../../shared/usage";
import { emitActivity } from "../../structs/activityEvents";
import { DatabaseService } from "../database";
import { isAutoplayTrack } from "../autoplay";
import { DiscordPlayerService, isGuessGameQueue } from "../discordPlayer";
import { announceLevelUps, type LevelUp } from "./announce";
import { videoIdOf } from "../songMatch";
import { applyListenMinute, applyRequest, leadArtist } from "./logic";
import { onInteraction, onVoiceState, present } from "./presence";
import { writeProfile } from "./store";

/**
 * Listener levels: once a minute every bot (private ones too) pays 1 XP to
 * each person listening in a channel where it is playing, and a little when
 * they hear a song they asked for. A Redis key per person and minute makes sure
 * two bots in one channel pay once. Never throws into bot code.
 */

const MINUTE_KEY_TTL_S = 180;
/** How long the last song heard is remembered (a short break keeps the same song from counting twice). */
const TRACK_KEY_TTL_S = 15 * 60;
/** The songs a person asked for and heard on a UTC day, kept until that day is surely over. */
const ASKED_KEY_TTL_S = 25 * 3600;

/**
 * Whether what the bot plays reaches the channel. Muted by the server, in a
 * stage's audience, at volume 0 or in the AFK channel (where Discord lets
 * nobody be heard) it plays to silence, and sitting in silence is not listening.
 */
function audible(queue: GuildQueue): boolean {
  const voice = queue.guild.members?.me?.voice;
  if (voice?.serverMute || voice?.suppress || queue.node.volume === 0) return false;
  return !queue.guild.afkChannelId || queue.channel?.id !== queue.guild.afkChannelId;
}

/** A member in the channel counts only if they can hear it. */
function listeners(channel: VoiceBasedChannel | null | undefined) {
  if (!channel) return [];
  return [...channel.members.values()].filter((m) => !m.user.bot && !m.voice.selfDeaf && !m.voice.serverDeaf);
}

const YOUTUBE = /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i;

/**
 * What makes two plays the same song. Not the track's id: the player gives a
 * new one each time a song is added. Nor the link as written: "&t=1" is not
 * another song, and "?v=" on any other site says nothing about one.
 */
function trackKey(track: Track | null | undefined): string | null {
  if (!track) return null;
  if (!track.url) return `${track.author}:${track.title}`;
  return (YOUTUBE.test(track.url) && videoIdOf(track.url)) || track.url.replace(/[?#].*$/, "");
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

  public static getInstance(): LevelTracker {
    if (!this.instance) this.instance = new LevelTracker();
    return this.instance;
  }

  public start(client: Client): void {
    if (this.client) return;
    this.client = client;
    client.on("voiceStateUpdate", onVoiceState);
    client.on("interactionCreate", onInteraction);
    this.startTimer = setTimeout(() => {
      void this.sample();
      this.timer = setInterval(() => void this.sample(), USAGE_SAMPLE_MS);
      this.timer.unref?.();
    }, msUntilNextSample(Date.now()) + 2_000);
    this.startTimer.unref?.();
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
        if (!queue || queue.deleted || !queue.connection || !queue.node.isPlaying() || !audible(queue)) continue;
        const members = listeners(queue.channel);
        if (members.length) sessions.push({ queue, members });
      }
      const there = await present([...new Set(sessions.flatMap((s) => s.members.map((m) => m.id)))], now);
      const claimed = await this.claimMinute([...there], now);

      const songOf = (queue: GuildQueue) => (isGuessGameQueue(queue) ? null : queue.currentTrack);
      const fresh = await this.newSongs(
        sessions.flatMap(({ queue, members }) => {
          const key = trackKey(songOf(queue));
          return key ? members.filter((m) => claimed.has(m.id)).map((m) => ({ id: m.id, key })) : [];
        })
      );

      /** Who asked for the song playing, if a person did (autoplay and radio picks keep a requester too). */
      const askerOf = (queue: GuildQueue) => {
        const track = songOf(queue);
        return track && !isAutoplayTrack(track) && !track.requestedBy?.bot ? track.requestedBy?.id : undefined;
      };
      const asked = await this.askedAndHeard(
        sessions.flatMap(({ queue, members }) => {
          const id = askerOf(queue);
          const key = trackKey(songOf(queue));
          return id && key && claimed.has(id) && members.some((m) => m.id === id) ? [{ id, key }] : [];
        }),
        day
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
        const asker = paid.find((m) => m.id === askerOf(queue) && asked.has(m.id));
        const up = asker ? await this.payRequest(queue, asker, day) : null;
        if (up) ups.push(up);
        if (ups.length) {
          console.log(`[Levels] ${queue.guild.id}: ${ups.map((u) => `${u.userId} ${u.from}->${u.to}`).join(", ")}`);
          void announceLevelUps(queue, ups);
        }
      }
    } catch (error) {
      warn("sample", error);
    }
  }

  /**
   * Which people hear a song they asked for that has not counted for them
   * today. Asking pays when the song is heard, not when it starts: a queue
   * skipped through, or two songs on loop all night, would earn the day's XP,
   * the request tasks and the request badges in minutes.
   */
  private async askedAndHeard(asked: Array<{ id: string; key: string }>, day: string): Promise<Set<string>> {
    if (asked.length === 0) return new Set();
    const p = getRedis().pipeline();
    for (const { id, key } of asked) {
      p.sadd(`levels:asked:${id}:${day}`, key);
      p.expire(`levels:asked:${id}:${day}`, ASKED_KEY_TTL_S);
    }
    const results = (await p.exec()) ?? [];
    return new Set(asked.filter((_, i) => results[i * 2]?.[1] === 1).map((a) => a.id));
  }

  /** Pays the song to the person who asked for it, `member`, who is hearing it. */
  private async payRequest(queue: GuildQueue, member: { id: string; displayName: string; user: { username: string } }, day: string): Promise<LevelUp | null> {
    emitActivity("songRequested", { userId: member.id, guildId: queue.guild.id });
    const award = await writeProfile({
      userId: member.id,
      username: member.user.username,
      guildId: queue.guild.id,
      day,
      update: (stats) => applyRequest(stats, day)
    }).catch((error: unknown) => (warn("song request", error), null));
    if (!award || award.levelAfter <= award.levelBefore) return null;
    return { userId: member.id, name: member.displayName, from: award.levelBefore, to: award.levelAfter };
  }
}
