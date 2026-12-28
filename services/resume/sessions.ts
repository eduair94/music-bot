import { GuildQueue, QueueFilters, QueueRepeatMode, Track } from "discord-player";
import { Client, PermissionFlagsBits, Routes, TextChannel, User, VoiceBasedChannel } from "discord.js";
import { ResumeSnapshotModel } from "../../models/ResumeSnapshot";
import { configuredInstances } from "../../shared/fleet";
import { markChosen } from "../autoplay";
import { toQueueTrack } from "../collectionPlayback";
import { DatabaseService } from "../database";
import { DiscordPlayerService, isGuessGameQueue, QueueMetadata } from "../discordPlayer";
import { enabledFilters } from "../effects";
import { withTimeout } from "../growth/logic";
import { listenersIn } from "../../utils/queue";
import { PlayerPanelService } from "../playerPanel";
import { type CheckpointStore, startCheckpoints, stopCheckpoints } from "./checkpoints";
import { buildSnapshot, CRASH_STREAK_MS, crashesOf, PanelRef, resumePlan, ResumeSkip, ResumeSnapshot, SavedTrack, SessionState, skipReason } from "./logic";
import { markPlacement } from "../../utils/queueOrder";

/**
 * Sessions survive a restart. At shutdown every live queue is saved (song,
 * position, queue, volume, loop, effects, autoplay/radio), its panel says the
 * bot is restarting and the music stops there; at startup each bot takes its
 * own saved sessions and, where people are still in the voice channel,
 * rejoins and continues from where the music was cut. A crash saves nothing,
 * so sessions are also stored while they play (./checkpoints.ts). Rules and
 * limits: ./logic.ts.
 */

const SAVE_TIMEOUT_MS = 3_000;
const PANEL_TIMEOUT_MS = 1_500;
const USER_TIMEOUT_MS = 3_000;
/** A rejoined voice connection that is not usable by then is given up. */
const VOICE_READY_TIMEOUT_MS = 30_000;
/** Between voice joins, so a restart with several sessions doesn't burst the gateway. */
const STAGGER_MS = 500;
/** Autoplay's no-repeat memory kept across the restart. */
const MAX_SEEN = 200;

export interface ResumeStore extends CheckpointStore {
  /** Replace this bot's saved sessions with `snapshots`. */
  replace(botId: string, snapshots: ResumeSnapshot[]): Promise<void>;
  /** Read and remove this bot's saved sessions. */
  take(botId: string): Promise<ResumeSnapshot[]>;
}

export const mongoResumeStore: ResumeStore = {
  async replace(botId, snapshots) {
    if (!DatabaseService.getInstance().isConnected()) throw new Error("database not connected");
    await ResumeSnapshotModel.bulkWrite([
      { deleteMany: { filter: { botId } } },
      ...snapshots.map((document) => ({ insertOne: { document } }))
    ]);
  },
  async update(botId, { saved, moved, ended }) {
    if (!DatabaseService.getInstance().isConnected()) throw new Error("database not connected");
    // The driver itself: this runs while music plays, and mongoose's casting of ten
    // 500-song queues held the process, audio included, for 250-370 ms (16 ms this way).
    await ResumeSnapshotModel.collection.bulkWrite(
      [
        ...saved.map((snapshot) => ({ replaceOne: { filter: { botId, guildId: snapshot.guildId }, replacement: { ...snapshot }, upsert: true } })),
        ...moved.map(({ guildId, ...at }) => ({ updateOne: { filter: { botId, guildId }, update: { $set: at } } })),
        ...(ended.length ? [{ deleteMany: { filter: { botId, guildId: { $in: ended } } } }] : [])
      ],
      { ignoreUndefined: true }
    );
  },
  async take(botId) {
    if (!DatabaseService.getInstance().isConnected()) return [];
    const found = (await ResumeSnapshotModel.find({ botId }).lean()) as ResumeSnapshot[];
    // Removed before any of them is revived: a session that crashes the bot is never replayed.
    if (found.length) await ResumeSnapshotModel.deleteMany({ botId });
    return found;
  }
};

/** The panel operations saving needs (PlayerPanelService; a fake in tests). */
export interface ResumePanels {
  panelRef(guildId: string): PanelRef | null;
  end(queue: GuildQueue, reason: "restarting"): Promise<unknown>;
}

function liveQueues(): GuildQueue[] {
  const player = DiscordPlayerService.getInstance().getPlayer();
  return player ? [...player.nodes.cache.values()] : [];
}

/** The volume people set. The player's own getter answers 100 while no stream runs (between two songs). */
function sessionVolume(queue: GuildQueue): number {
  const kept = queue.filters?._lastFiltersCache?.volume;
  return typeof kept === "number" ? kept : queue.node.volume;
}

function readSession(queue: GuildQueue, botId: string, panel: PanelRef | null): SessionState {
  const metadata = (queue.metadata || {}) as QueueMetadata;
  const current = queue.currentTrack ?? null;
  const now = new Date();
  const { crashed } = metadata;
  return {
    botId,
    guildId: queue.guild.id,
    now,
    guessGame: isGuessGameQueue(queue),
    voiceChannelId: queue.channel?.id ?? null,
    textChannelId: metadata.channel?.id ?? null,
    panel,
    current,
    positionMs: current ? (queue.node.getTimestamp()?.current.value ?? 0) : 0,
    // `true` = the stream's own clock, without the speed of nightcore or vaporwave applied.
    streamMs: current ? (queue.node.getTimestamp(true)?.current.value ?? 0) : 0,
    paused: Boolean(queue.dispatcher?.paused),
    listeners: listenersIn(queue.channel),
    tracks: queue.tracks.toArray(),
    volume: sessionVolume(queue),
    repeatMode: queue.repeatMode,
    autoplay: Boolean(metadata.autoplay),
    autoplaySeen: [...(metadata.autoplaySeen ?? [])].slice(-MAX_SEEN),
    radio: metadata.radio ?? null,
    audioBitrate: metadata.audioBitrate ?? 128,
    filters: enabledFilters(queue),
    crashes: crashed && now.getTime() - crashed.at < CRASH_STREAK_MS ? crashed.times : 0
  };
}

/** Every live session worth coming back to, with its queue. One that cannot be read is left out. */
function readSessions(queues: GuildQueue[], botId: string, panels: Pick<ResumePanels, "panelRef">): { queue: GuildQueue; snapshot: ResumeSnapshot }[] {
  const sessions: { queue: GuildQueue; snapshot: ResumeSnapshot }[] = [];
  for (const queue of queues) {
    if (queue.deleted) continue;
    try {
      const snapshot = buildSnapshot(readSession(queue, botId, panels.panelRef(queue.guild.id)));
      if (snapshot) sessions.push({ queue, snapshot });
    } catch (error) {
      console.warn(`[Resume] Could not read the session in ${queue.guild?.id}:`, (error as Error)?.message ?? error);
    }
  }
  return sessions;
}

/** From now on, keep what is playing stored in case the process dies. Call it once the last run's sessions were taken. */
export function keepSessions(client: Client, deps: { store?: ResumeStore; panels?: ResumePanels; queues?: () => GuildQueue[] } = {}): void {
  const botId = client.user?.id;
  if (!botId) return;
  const panels = deps.panels ?? PlayerPanelService.getInstance();
  const queues = deps.queues ?? liveQueues;
  startCheckpoints(botId, deps.store ?? mongoResumeStore, () =>
    readSessions(queues(), botId, panels).map(({ snapshot }) => ({ ...snapshot, checkpoint: true }))
  );
}

/** This bot is stopped for good: nothing of it comes back at a later start. Never throws. */
export async function forgetSessions(client: Client, store: ResumeStore = mongoResumeStore): Promise<void> {
  await stopCheckpoints();
  const botId = client.user?.id;
  if (botId) await withTimeout(store.replace(botId, []), SAVE_TIMEOUT_MS, undefined);
}

/**
 * Shutdown: save every session worth coming back to, tell each one's channel
 * (on its panel) that the music returns, and stop it there, so nothing plays
 * on or changes while the rest of the shutdown runs. Bounded in time and never
 * throws: the process is on its way out. Returns how many were saved.
 */
export async function saveSessions(
  client: Client,
  deps: { store?: ResumeStore; panels?: ResumePanels; queues?: () => GuildQueue[] } = {}
): Promise<number> {
  const botId = client.user?.id;
  if (!botId) return 0;
  const store = deps.store ?? mongoResumeStore;
  const panels = deps.panels ?? PlayerPanelService.getInstance();

  // First, or a late one would find the queues stopped below and wipe what is saved here.
  await stopCheckpoints();
  const sessions = readSessions((deps.queues ?? liveQueues)(), botId, panels);

  // Written even when empty: it clears whatever an earlier shutdown left unclaimed.
  const saved = await withTimeout(
    store.replace(botId, sessions.map((s) => s.snapshot)).then(
      () => true,
      (error) => {
        console.warn("[Resume] Could not save sessions:", (error as Error)?.message ?? error);
        return false;
      }
    ),
    SAVE_TIMEOUT_MS,
    false
  );
  if (!saved || sessions.length === 0) return 0;

  await withTimeout(
    Promise.allSettled(
      sessions.map(({ queue }) => {
        ((queue.metadata || {}) as QueueMetadata).restarting = true;
        return panels.end(queue, "restarting");
      })
    ),
    PANEL_TIMEOUT_MS,
    []
  );
  for (const { queue } of sessions) {
    try {
      if (!queue.deleted) queue.delete();
    } catch (error) {
      console.warn(`[Resume] Could not stop the session in ${queue.guild?.id}:`, (error as Error)?.message ?? error);
    }
  }
  return sessions.length;
}

export type ResumeOutcome = "resumed" | "failed" | ResumeSkip;

/** What reviving needs from the player (DiscordPlayerService; fakes in tests). */
export interface ReviveDeps {
  player?: Pick<DiscordPlayerService, "getQueue" | "createQueue">;
  makeTrack?: typeof toQueueTrack;
  voiceTimeoutMs?: number;
}

/** The "restarting" panel of a saved session: the new session posts its own. */
async function dropPanel(client: Client, panel: PanelRef | null): Promise<void> {
  if (!panel) return;
  await withTimeout(client.rest.delete(Routes.channelMessage(panel.channelId, panel.messageId)), PANEL_TIMEOUT_MS, undefined);
}

async function resolveUsers(client: Client, tracks: SavedTrack[]): Promise<Map<string, User>> {
  const ids = [...new Set(tracks.map((t) => t.requestedById).filter((id): id is string => Boolean(id)))];
  const users = new Map<string, User>();
  await Promise.all(
    ids.map(async (id) => {
      const user = client.users.cache.get(id) ?? (await withTimeout<User | null>(client.users.fetch(id), USER_TIMEOUT_MS, null));
      if (user) users.set(id, user);
    })
  );
  return users;
}

const isBusy = (queue: GuildQueue): boolean => Boolean(queue.currentTrack || queue.tracks.size > 0 || isGuessGameQueue(queue));

/** Another bot of the fleet is in `voice`: it answered a /play there while this one was away. */
function fleetBotIn(voice: VoiceBasedChannel, selfId: string | undefined): boolean {
  const fleet = new Set(configuredInstances().map((member) => member.applicationId));
  return voice.members.some((member) => member.id !== selfId && fleet.has(member.id));
}

/**
 * Resolves once the queue's voice connection is usable. The player would
 * wait its whole connection timeout (two minutes) for a join Discord never
 * completes, with the song already marked as playing.
 */
function voiceReady(queue: GuildQueue, timeoutMs: number): Promise<void> {
  const connection = queue.connection;
  if (!connection) return Promise.reject(new Error("No voice connection"));
  // Compared as text: the status enum belongs to discord-voip, which only discord-player depends on.
  const status = () => String(connection.state.status);
  if (status() === "ready") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer);
      connection.off("stateChange", onChange);
      if (error) reject(error);
      else resolve();
    };
    const onChange = () => {
      if (status() === "ready") settle();
      else if (status() === "destroyed") settle(new Error("The voice connection was closed"));
    };
    const timer = setTimeout(() => settle(new Error(`The voice connection was not ready after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    connection.on("stateChange", onChange);
  });
}

/** Bring one saved session back, or say why it stays ended. */
export async function reviveSession(client: Client, snapshot: ResumeSnapshot, deps: ReviveDeps = {}): Promise<ResumeOutcome> {
  const service = deps.player ?? DiscordPlayerService.getInstance();
  const makeTrack = deps.makeTrack ?? toQueueTrack;
  const guild = client.guilds.cache.get(snapshot.guildId);
  const channel = guild?.channels.cache.get(snapshot.voiceChannelId);
  const voice = channel?.isVoiceBased() ? channel : null;
  const existing = guild ? service.getQueue(guild.id) : null;
  const live = existing && !existing.deleted ? existing : null;
  // Joinable: visible, open to the bot and not full. Right after a crash Discord may still count the bot
  // among those in the channel, which makes a small one look full. Speaking is what /play asks for on
  // top (utils/playFlow.ts enqueue).
  const me = guild?.members.me;
  const allowed = Boolean(
    voice && me && (voice.joinable || me.voice.channelId === voice.id) && voice.permissionsFor(me)?.has(PermissionFlagsBits.Speak)
  );

  const reason = skipReason(snapshot, {
    now: new Date(),
    voice: !voice ? "missing" : allowed ? "ok" : "unjoinable",
    listeners: listenersIn(voice),
    busy: Boolean(live && isBusy(live)) || Boolean(voice && fleetBotIn(voice, client.user?.id))
  });
  await dropPanel(client, snapshot.panel);
  const plan = resumePlan(snapshot);
  if (reason || !guild || !voice || !plan || !client.user) return reason ?? "failed";

  const users = await resolveUsers(client, [plan.first, ...plan.rest]);
  const fallback = client.user;
  const toTrack = (saved: SavedTrack): Track | null => {
    const requestedBy = (saved.requestedById && users.get(saved.requestedById)) || fallback;
    const track = makeTrack(
      { title: saved.title, author: saved.author, url: saved.url, thumbnail: saved.thumbnail, duration: saved.durationSec },
      requestedBy
    );
    if (track && saved.autoplay) track.setMetadata(saved.aiRadio ? { autoplay: true, aiRadio: true } : { autoplay: true });
    if (saved.chosen) markChosen(track);
    if (track) markPlacement([track], saved);
    return track;
  };
  const first = toTrack(plan.first);
  if (!first) return "failed";
  const rest = plan.rest.map(toTrack).filter((track): track is Track => track !== null);

  const textRaw = snapshot.textChannelId ? guild.channels.cache.get(snapshot.textChannelId) : null;
  const text = textRaw && textRaw.isTextBased() && "send" in textRaw ? (textRaw as unknown as TextChannel) : null;

  const queue = await service.createQueue(guild, text, snapshot.volume);
  const entry = queue.tasksQueue.acquire();
  await entry.getTask();
  try {
    // A /play that got in first owns the session now.
    if (queue.deleted || isBusy(queue)) return "busy";

    const metadata = (queue.metadata || {}) as QueueMetadata;
    if (text && !metadata.channel) metadata.channel = text;
    metadata.audioBitrate = Math.max(metadata.audioBitrate ?? 0, snapshot.audioBitrate);
    metadata.autoplay = snapshot.autoplay;
    metadata.autoplaySeen = new Set(snapshot.autoplaySeen);
    metadata.radio = snapshot.radio ?? undefined;
    const crashes = crashesOf(snapshot);
    if (crashes) metadata.crashed = { times: crashes, at: Date.now() };
    // A pause is put back when the song starts (services/discordPlayer.ts): before that there is no audio to pause.
    if (plan.continues) metadata.resumed = { track: first, fromMs: plan.fromMs, paused: snapshot.paused };
    queue.metadata = metadata;
    const repeatMode = Object.values(QueueRepeatMode).find((mode) => mode === snapshot.repeatMode);
    if (repeatMode !== undefined) queue.setRepeatMode(repeatMode);

    if (!queue.connection || queue.channel?.id !== voice.id) await queue.connect(voice, { deaf: true });
    await voiceReady(queue, deps.voiceTimeoutMs ?? VOICE_READY_TIMEOUT_MS);
    // Before anything plays this only records the effects; the first song starts with them.
    if (snapshot.filters.length) await queue.filters.ffmpeg.setFilters(snapshot.filters as (keyof QueueFilters)[]);
    if (rest.length) queue.addTrack(rest);
    await queue.node.play(first, { queue: false, seek: plan.seekMs });
  } catch (error) {
    // Don't leave a silent bot sitting in the channel (a queue that was already there stays).
    if (!live && !queue.deleted && !queue.currentTrack) queue.delete();
    throw error;
  } finally {
    queue.tasksQueue.release();
  }

  const at = Math.round(plan.fromMs / 1000);
  console.log(`[Resume] ▶️ ${guild.name}: "${first.title}" from ${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")} (+${rest.length} queued)`);
  return "resumed";
}

/**
 * Startup: take this bot's saved sessions and bring back the ones that still
 * have listeners, side by side: a voice channel that never connects must not
 * keep the others silent. Never throws. Returns how many resumed.
 */
export async function restoreSessions(
  client: Client,
  deps: { store?: ResumeStore; revive?: (client: Client, snapshot: ResumeSnapshot) => Promise<ResumeOutcome>; staggerMs?: number } = {}
): Promise<number> {
  const botId = client.user?.id;
  if (!botId) return 0;
  const revive = deps.revive ?? reviveSession;

  let snapshots: ResumeSnapshot[];
  try {
    snapshots = await (deps.store ?? mongoResumeStore).take(botId);
  } catch (error) {
    console.warn("[Resume] Could not read saved sessions:", (error as Error)?.message ?? error);
    return 0;
  }

  const staggerMs = deps.staggerMs ?? STAGGER_MS;
  const outcomes = await Promise.all(
    snapshots.map(async (snapshot, i): Promise<ResumeOutcome> => {
      if (i) await new Promise((resolve) => setTimeout(resolve, i * staggerMs));
      const outcome = await revive(client, snapshot).catch((error): ResumeOutcome => {
        console.warn(`[Resume] Could not resume in ${snapshot.guildId}:`, (error as Error)?.message ?? error);
        return "failed";
      });
      if (outcome !== "resumed") console.log(`[Resume] ⏭️ ${snapshot.guildId} stays ended: ${outcome}`);
      return outcome;
    })
  );
  const resumed = outcomes.filter((outcome) => outcome === "resumed").length;
  if (snapshots.length) console.log(`[Resume] ✅ Resumed ${resumed}/${snapshots.length} sessions after the restart`);
  return resumed;
}
