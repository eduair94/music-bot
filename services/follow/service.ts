import type { GuildQueue, Track } from "discord-player";
import type { Client, Guild, GuildMember, Presence, VoiceState } from "discord.js";
import { mention } from "../../structs/commandRegistry";
import { presenceWorthKeeping } from "../../utils/gateway";
import { i18n, runWithLocale, type BotLocale } from "../../utils/i18n";
import { INSTANCE, INSTANCE_NAME } from "../../utils/instance";
import { canUse, denialMessage } from "../../utils/permissions";
import { enqueue, playErrorMessage, playRejectionMessage, PlayRejection, type EnqueueRequest } from "../../utils/playFlow";
import { safeText } from "../../utils/format";
import { DiscordPlayerService, type QueueMetadata } from "../discordPlayer";
import { PlayerPanelService } from "../playerPanel";
import { isLeavingToRejoin } from "../voiceReady";
import { driftSeekMs, FOLLOW_IDLE_MS, followSong, seekTargetMs, spotifyNow, type ActivityLike, type SpotifyNow } from "./logic";
import { claimFollowMarker, readFollowMarker, refreshFollowMarker, releaseFollowMarker, type FollowMarker } from "./marker";
import { markFollowed, unmarkFollowed } from "./registry";

/**
 * Listen along (/follow) on an instance with the Presence Intent: plays the
 * song one member plays on Spotify, in their voice channel, and keeps up as
 * they change songs, pause or seek. One session per server. It ends when:
 * - the member uses /follow stop (or someone allowed to stop the music does),
 * - the member leaves the voice channel,
 * - their Spotify stays paused or closed for FOLLOW_IDLE_MS,
 * - anyone queues music in that server (/play and friends, the panel, the
 *   dashboard): the new music plays and the follow is over ("takeover"),
 * - the music is stopped or the bot leaves.
 * Only the member who started it is ever followed.
 */

export type FollowEnd = "stop" | "left" | "idle" | "takeover" | "refused" | "stopped";

export interface FollowOutcome {
  ok: boolean;
  message: string;
  queue?: GuildQueue | null;
}

interface Session {
  /** Unique per start: names the Redis marker and the songs this session queues. */
  id: string;
  /** Set once it ended: work still running for it (an enqueue) must undo itself. */
  ended: boolean;
  guild: Guild;
  userId: string;
  voiceChannelId: string;
  textChannelId: string | null;
  locale: BotLocale;
  /** The member's Spotify song right now (null: paused or closed). */
  latest: SpotifyNow | null;
  /** Spotify track the bot plays for them, and the player track it queued. */
  trackId: string | null;
  queuedTrackId: string | null;
  pausedByUs: boolean;
  idle: ReturnType<typeof setTimeout> | null;
  syncing: boolean;
  dirty: boolean;
}

/** Side effects, replaceable in tests. */
export interface FollowDeps {
  enqueue(request: EnqueueRequest): Promise<{ track: Pick<Track, "id">; queue: GuildQueue; position: number }>;
  getQueue(guildId: string): GuildQueue | null;
  /** Stop the music (PlayerPanelService.stop: the bot leaves unless 24/7 keeps it). */
  stopMusic(queue: GuildQueue): Promise<unknown>;
  /** Put the server's leave timers back (DiscordPlayerService.applyServerOptions). */
  restoreOptions(queue: GuildQueue): Promise<void>;
  /** null = allowed, else the refusal to show. */
  allowed(member: GuildMember, group: "skip" | "stop_leave"): Promise<string | null>;
  post(guild: Guild, channelId: string, content: string): Promise<void>;
  readMarker(guildId: string): Promise<FollowMarker | null>;
  /** Atomically take the server's marker; false when another session holds it. */
  claimMarker(guildId: string, marker: FollowMarker): Promise<boolean>;
  refreshMarker(guildId: string, marker: FollowMarker): Promise<void>;
  releaseMarker(guildId: string, marker: FollowMarker): Promise<void>;
  now(): number;
}

const NO_PINGS = { parse: [] as [] };

const realDeps: FollowDeps = {
  enqueue: (request) => enqueue(request),
  getQueue: (guildId) => {
    const queue = DiscordPlayerService.getInstance().getQueue(guildId);
    return queue && !queue.deleted ? queue : null;
  },
  stopMusic: (queue) => PlayerPanelService.getInstance().stop(queue),
  restoreOptions: (queue) => DiscordPlayerService.getInstance().applyServerOptions(queue),
  allowed: async (member, group) => {
    const verdict = await canUse(member, group);
    return verdict.ok ? null : denialMessage(verdict);
  },
  post: async (guild, channelId, content) => {
    const channel = guild.channels.cache.get(channelId);
    if (channel?.isSendable()) await channel.send({ content, allowedMentions: NO_PINGS }).catch(() => undefined);
  },
  readMarker: readFollowMarker,
  claimMarker: claimFollowMarker,
  refreshMarker: refreshFollowMarker,
  releaseMarker: releaseFollowMarker,
  now: () => Date.now()
};

/** Markers are refreshed this often while a session lives (MARKER_TTL_S is longer). */
const MARKER_REFRESH_MS = 60_000;

/** The session ended while one of its steps was running; that step undid its part. */
class FollowCancelled extends Error {}

/** What the player keeps of a queued track that tells this session's songs apart. */
type TrackLike = { raw?: unknown; requestedBy?: { id: string } | null };
const tokenOf = (track: TrackLike) => (track.raw as { followToken?: unknown } | undefined)?.followToken;

let sessionSeq = 0;

export class FollowService {
  private static instance: FollowService | null = null;
  private readonly sessions = new Map<string, Session>();
  private refresher: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: FollowDeps = realDeps) {}

  public static getInstance(): FollowService {
    return (FollowService.instance ??= new FollowService());
  }

  /** Who this instance follows in a server, if anyone. */
  public followedIn(guildId: string): string | null {
    return this.sessions.get(guildId)?.userId ?? null;
  }

  /** Wire the gateway and player events (instances with the Presence Intent only). */
  public attach(client: Client): void {
    client.on("presenceUpdate", (_old, presence) => this.onPresence(presence));
    client.on("voiceStateUpdate", (_old, state) => this.onVoice(state));
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return;
    player.events.on("audioTrackAdd", (queue, track) => this.handleTrackAdd(queue.guild.id, [track]));
    player.events.on("audioTracksAdd", (queue, tracks) => this.handleTrackAdd(queue.guild.id, tracks));
    player.events.on("playerStart", (queue, track) => void this.handleStart(queue.guild.id, track.id));
    player.events.on("queueDelete", (queue) => void this.handleQueueGone(queue.guild.id));
    player.events.on("disconnect", (queue) => void this.handleQueueGone(queue.guild.id));
  }

  // ------------------------------------------------------------ commands

  public async start(options: { guild: Guild; member: GuildMember; textChannelId: string | null; locale: BotLocale }): Promise<FollowOutcome> {
    const { guild, member } = options;
    const fail = (message: string): FollowOutcome => ({ ok: false, message });
    const voice = member.voice.channel;
    if (!voice) return fail(i18n.__mf("follow.notInVoice", { command: mention("follow", "start") }));

    // One listen-along per server, on any instance (a marker naming this
    // instance without a session here is left over from a restart).
    const existing = this.sessions.get(guild.id);
    if (existing?.userId === member.id) return { ok: true, message: i18n.__mf("follow.already", { bot: INSTANCE_NAME }) };
    if (existing) return fail(i18n.__mf("follow.busy", { user: `<@${existing.userId}>` }));
    const marker = await this.deps.readMarker(guild.id);
    if (marker && marker.instance !== INSTANCE) return fail(i18n.__mf("follow.busy", { user: `<@${marker.userId}>` }));

    const now = spotifyNow((guild.presences.cache.get(member.id)?.activities ?? []) as readonly ActivityLike[]);
    if (!now) return fail(i18n.__("follow.noSpotify"));

    // Replacing music other people are hearing is a DJ action, like /playnow.
    const queue = this.deps.getQueue(guild.id);
    if (queue?.currentTrack && queue.channel?.members.some((m) => !m.user.bot && m.id !== member.id)) {
      const denied = await this.deps.allowed(member, "skip");
      if (denied) return fail(denied);
    }

    const session: Session = {
      id: `${INSTANCE}:${process.pid}:${Date.now().toString(36)}:${++sessionSeq}`,
      ended: false,
      guild,
      userId: member.id,
      voiceChannelId: voice.id,
      textChannelId: options.textChannelId,
      locale: options.locale,
      latest: now,
      trackId: null,
      queuedTrackId: null,
      pausedByUs: false,
      idle: null,
      syncing: true,
      dirty: false
    };
    this.sessions.set(guild.id, session);
    markFollowed(guild.id, member.id);
    const cancelled = () => fail(i18n.__("follow.cancelled"));

    try {
      // Two instances asked at once: only one gets the server.
      if (!(await this.deps.claimMarker(guild.id, this.markerOf(session)))) {
        const holder = await this.deps.readMarker(guild.id);
        this.forget(session);
        return fail(i18n.__mf("follow.busy", { user: `<@${holder?.userId ?? member.id}>` }));
      }
      if (!this.live(session)) return cancelled();
      await this.playSong(session, now);
    } catch (error) {
      if (error instanceof FollowCancelled) return cancelled();
      this.forget(session);
      return fail(errorText(error, now));
    } finally {
      session.syncing = false;
    }
    if (!this.live(session)) return cancelled();

    this.keepMarkersFresh();
    const channel = `<#${voice.id}>`;
    if (session.textChannelId) {
      const notice = i18n.__mf("follow.startedNotice", {
        bot: INSTANCE_NAME,
        user: `<@${member.id}>`,
        channel,
        play: mention("play"),
        stop: mention("follow", "stop")
      });
      await this.deps.post(guild, session.textChannelId, `🎧 ${notice}`);
    }
    if (session.dirty) void this.sync(session);
    return {
      ok: true,
      message: i18n.__mf("follow.started", { bot: INSTANCE_NAME, channel, stop: mention("follow", "stop") }),
      queue: this.deps.getQueue(guild.id)
    };
  }

  public async stop(guild: Guild, member: GuildMember): Promise<FollowOutcome> {
    const session = this.sessions.get(guild.id);
    if (!session) return { ok: false, message: i18n.__("follow.notFollowing") };
    if (session.userId !== member.id) {
      const denied = await this.deps.allowed(member, "stop_leave");
      if (denied) return { ok: false, message: i18n.__mf("follow.notYours", { user: `<@${session.userId}>` }) };
    }
    const queue = this.deps.getQueue(guild.id);
    await this.end(session, "stop");
    return { ok: true, message: i18n.__mf("follow.stopped", { user: `<@${session.userId}>` }), queue };
  }

  // -------------------------------------------------------------- events

  private onPresence(presence: Presence): void {
    const guild = presence.guild;
    if (!guild) return;
    const session = this.sessions.get(guild.id);
    if (session?.userId === presence.userId) {
      this.handlePresence(guild.id, presence.userId, presence.activities);
      return;
    }
    // The cache only refuses new entries; drop a stale one (stopped Spotify).
    if (!presenceWorthKeeping(presence)) guild.presences.cache.delete(presence.userId);
  }

  private onVoice(state: VoiceState): void {
    if (state.id === state.client.user?.id) {
      const session = this.sessions.get(state.guild.id);
      // Out only to join again (a hung voice connection): the session goes on.
      if (!state.channelId && isLeavingToRejoin(state.guild.id)) return;
      if (session && state.channelId !== session.voiceChannelId) void this.end(session, "stopped");
      return;
    }
    this.handleVoice(state.guild.id, state.id, state.channelId);
  }

  public handlePresence(guildId: string, userId: string, activities: readonly ActivityLike[]): void {
    const session = this.sessions.get(guildId);
    if (session?.userId !== userId) return;
    session.latest = spotifyNow(activities);
    void this.sync(session);
  }

  public handleVoice(guildId: string, userId: string, channelId: string | null): void {
    const session = this.sessions.get(guildId);
    if (session?.userId === userId && channelId !== session.voiceChannelId) void this.end(session, "left");
  }

  /** Songs added to the queue: any that this session did not queue itself is a takeover. */
  public handleTrackAdd(guildId: string, tracks: readonly TrackLike[]): void {
    const session = this.sessions.get(guildId);
    if (!session) return;
    const other = tracks.find((track) => !this.isOwn(session, track));
    if (!other) return;
    void this.end(session, "takeover", other.requestedBy?.id ?? null);
  }

  private isOwn(session: Session, track: TrackLike): boolean {
    const token = tokenOf(track);
    return typeof token === "string" && token.startsWith(`${session.id}#`);
  }

  public async handleStart(guildId: string, trackId: string): Promise<void> {
    const session = this.sessions.get(guildId);
    const latest = session?.latest;
    if (!session || !latest || trackId !== session.queuedTrackId || latest.trackId !== session.trackId) return;
    const queue = this.deps.getQueue(guildId);
    const target = seekTargetMs(latest, this.deps.now());
    if (queue && target !== null) await queue.node.seek(target).catch(() => false);
  }

  public async handleQueueGone(guildId: string): Promise<void> {
    const session = this.sessions.get(guildId);
    if (session) await this.end(session, "stopped");
  }

  // ------------------------------------------------------------ playback

  /** Bring the bot in line with the member's latest Spotify state, one change at a time. */
  private async sync(session: Session): Promise<void> {
    if (session.syncing) {
      session.dirty = true;
      return;
    }
    session.syncing = true;
    try {
      do {
        session.dirty = false;
        await this.apply(session);
      } while (session.dirty && this.live(session));
    } catch (error) {
      if (error instanceof FollowCancelled || !this.live(session)) return;
      const latest = session.latest;
      const reason = runWithLocale(session.locale, () => errorText(error, latest));
      if (error instanceof PlayRejection) await this.end(session, "refused", null, reason);
      else if (latest) await this.notify(session, "follow.songFailed", { song: songName(latest), reason }, "⚠️");
    } finally {
      session.syncing = false;
    }
  }

  private async apply(session: Session): Promise<void> {
    if (!this.live(session)) return;
    const queue = this.deps.getQueue(session.guild.id);
    const now = session.latest;

    if (!now) {
      if (queue?.currentTrack && !queue.node.isPaused()) {
        queue.node.pause();
        session.pausedByUs = true;
      }
      this.armIdle(session);
      return;
    }
    this.clearIdle(session);

    const ours = queue?.currentTrack?.id === session.queuedTrackId;
    if (now.trackId === session.trackId && queue && ours) {
      if (session.pausedByUs && queue.node.isPaused()) queue.node.resume();
      session.pausedByUs = false;
      const target = driftSeekMs(now, this.deps.now(), queue.node.playbackTime);
      if (target !== null) await queue.node.seek(target).catch(() => false);
      return;
    }
    await this.playSong(session, now);
  }

  /**
   * Queue the member's song first and start it now (replacing what plays).
   * The session can end while the song is being queued (/follow stop, the
   * member leaves, someone queues music): then the song is taken back out and
   * FollowCancelled is thrown, so nothing is left playing for a dead session.
   */
  private async playSong(session: Session, now: SpotifyNow): Promise<void> {
    const guild = session.guild;
    const member = guild.members.cache.get(session.userId) ?? (await guild.members.fetch(session.userId).catch(() => null));
    if (!this.live(session)) throw new FollowCancelled();
    if (!member) throw new PlayRejection("notInVoice");
    const voice = guild.channels.cache.get(session.voiceChannelId);
    const textRaw = session.textChannelId ? guild.channels.cache.get(session.textChannelId) : null;

    // The token rides on track.raw: the add event of this song is not a takeover.
    const song = { ...followSong(now), followToken: `${session.id}#${now.trackId}#${++sessionSeq}` };
    const result = await this.deps.enqueue({
      guild,
      member,
      voiceChannel: voice?.isVoiceBased() ? voice : null,
      textChannel: textRaw?.isSendable() ? (textRaw as EnqueueRequest["textChannel"]) : null,
      query: `${song.artist} - ${song.title}`,
      next: true,
      song
    });
    const queue = result.queue;
    if (!this.live(session)) {
      await this.takeBack(queue, result.track);
      throw new FollowCancelled();
    }

    session.trackId = now.trackId;
    session.queuedTrackId = result.track.id;
    const metadata = (queue.metadata || {}) as QueueMetadata;
    metadata.follow = { userId: session.userId };
    queue.metadata = metadata;
    // Between two Spotify songs the queue is empty for a moment: don't leave.
    (queue.options as { leaveOnEnd: boolean }).leaveOnEnd = false;

    if (result.position >= 1) {
      if (queue.node.isPaused()) queue.node.resume();
      queue.node.skip();
    }
    session.pausedByUs = false;
  }

  /** Undo a song queued for a session that ended meanwhile. */
  private async takeBack(queue: GuildQueue, track: Pick<Track, "id">): Promise<void> {
    if (queue.deleted) return;
    if (queue.currentTrack?.id === track.id) {
      // Someone else's music is waiting (a takeover): let it play. Else nothing should.
      if (queue.tracks.size > 0) queue.node.skip();
      else await this.deps.stopMusic(queue);
      return;
    }
    const queued = queue.tracks.toArray().find((t) => t.id === track.id);
    if (queued) queue.removeTrack(queued);
  }

  // ------------------------------------------------------------ endings

  private async end(session: Session, reason: FollowEnd, byId: string | null = null, detail = ""): Promise<void> {
    if (this.sessions.get(session.guild.id) !== session) return;
    this.forget(session);
    const queue = this.deps.getQueue(session.guild.id);
    if (queue) {
      const metadata = (queue.metadata || {}) as QueueMetadata;
      delete metadata.follow;
      // The member is gone, done or idle: their music stops with the follow.
      // A takeover keeps the new music; the leave timers come back.
      const stops = reason === "stop" || reason === "left" || reason === "idle" || reason === "refused";
      // Nothing left to play (the bot was moved between two songs): nothing would end the session.
      const idle = !queue.currentTrack && queue.tracks.size === 0;
      if (stops || idle) await this.deps.stopMusic(queue);
      else await this.deps.restoreOptions(queue);
    }

    const user = `<@${session.userId}>`;
    if (reason === "left") await this.notify(session, "follow.ended.left", { user });
    else if (reason === "idle") await this.notify(session, "follow.ended.idle", { user });
    else if (reason === "takeover") await this.notify(session, "follow.ended.takeover", { user, by: byId ? `<@${byId}>` : INSTANCE_NAME });
    else if (reason === "refused") await this.notify(session, "follow.ended.refused", { user, reason: detail });
  }

  private live(session: Session): boolean {
    return !session.ended && this.sessions.get(session.guild.id) === session;
  }

  /** Drop the session's state (no messages, no music changes). */
  private forget(session: Session): void {
    if (session.ended) return;
    session.ended = true;
    this.clearIdle(session);
    if (this.sessions.get(session.guild.id) === session) this.sessions.delete(session.guild.id);
    unmarkFollowed(session.guild.id, session.userId);
    void this.deps.releaseMarker(session.guild.id, this.markerOf(session));
    const cached = session.guild.presences?.cache.get(session.userId);
    if (cached && !presenceWorthKeeping(cached)) session.guild.presences.cache.delete(session.userId);
    if (this.sessions.size === 0 && this.refresher) {
      clearInterval(this.refresher);
      this.refresher = null;
    }
  }

  private armIdle(session: Session): void {
    if (session.idle) return;
    session.idle = setTimeout(() => {
      session.idle = null;
      void this.end(session, "idle");
    }, FOLLOW_IDLE_MS);
  }

  private clearIdle(session: Session): void {
    if (session.idle) clearTimeout(session.idle);
    session.idle = null;
  }

  private markerOf(session: Session): FollowMarker {
    return { instance: INSTANCE, userId: session.userId, voiceChannelId: session.voiceChannelId, session: session.id };
  }

  /** Extend each live session's marker (only while it still holds it); stops with the last session. */
  private keepMarkersFresh(): void {
    if (this.refresher) return;
    this.refresher = setInterval(() => {
      if (this.sessions.size === 0) {
        if (this.refresher) clearInterval(this.refresher);
        this.refresher = null;
        return;
      }
      for (const session of this.sessions.values()) void this.deps.refreshMarker(session.guild.id, this.markerOf(session));
    }, MARKER_REFRESH_MS);
    this.refresher.unref?.();
  }

  private async notify(session: Session, key: string, values: Record<string, string>, emoji = "🎧"): Promise<void> {
    if (!session.textChannelId) return;
    const text = runWithLocale(session.locale, () => i18n.__mf(key, values));
    await this.deps.post(session.guild, session.textChannelId, `${emoji} ${text}`);
  }

}

function songName(now: SpotifyNow): string {
  return safeText(`${now.artists.join(", ")} - ${now.title}`, 80);
}

/** A refusal or player error as text, in the current language. */
function errorText(error: unknown, now: SpotifyNow | null): string {
  const query = now ? songName(now) : "";
  return error instanceof PlayRejection ? playRejectionMessage(error, query) : playErrorMessage(error, query);
}
