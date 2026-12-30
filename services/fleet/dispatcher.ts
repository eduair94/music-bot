import { QueryType, SearchQueryType } from "discord-player";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  CommandInteraction,
  Guild,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  RepliableInteraction,
  VoiceBasedChannel
} from "discord.js";
import { GuildSettings } from "../../models/GuildSettings";
import {
  chooseInstance,
  configuredInstances,
  fleetEnabled,
  instanceName,
  inviteUrl,
  LivePlaybackState,
  missingInstances,
  presenceInstances,
  RouteCandidate
} from "../../shared/fleet";
import { botSiteLink } from "../../shared/growth";
import { SITE_URL } from "../../shared/links";
import {
  getInstancePlaybackState,
  getInstanceStatus,
  isInstanceInGuild,
  isRedisAvailable
} from "../../shared/services/redis";
import type { BotCommandParams, BusCollectionTrack, BusCommand } from "../../shared/types";
import { ActionType, logAction } from "../../utils/actionLog";
import { isExpiredInteraction } from "../../utils/ackGuard";
import { djVerdict, forwardedCommandGate } from "../../utils/permissions";
import { formatDuration, isHttpUrl, linkLabel, safeText } from "../../utils/format";
import { isLiveTrack } from "../sourceQueries";
import { currentLocale, i18n } from "../../utils/i18n";
import { isPrimary } from "../../utils/instance";
import { noteAnswer, noteSlowStart } from "../../utils/slowStart";
import { listenersIn } from "../../utils/queue";
import { cantJoinHint, cantJoinMessage } from "../../utils/voiceAccess";
import { DatabaseService } from "../database";
import { DiscordPlayerService, isGuessGameQueue } from "../discordPlayer";
import { EFFECT_FILTERS } from "../effects";
import { GuildSettingsService } from "../guildSettings";
import { PremiumGuildService } from "../premiumGuild";
import { noteRefusal } from "../telemetry/events";
import { sendToInstance, BusResult } from "./bus";
import { pickFollowInstance } from "../follow/logic";
import { readFollowMarker } from "../follow/marker";
import { mention } from "../../structs/commandRegistry";

/**
 * The primary's side of the fleet: picks which Bypass instance serves a
 * voice channel, hands /play over to it, and forwards controls typed in the
 * primary to the instance playing in the member's channel. With no extra
 * instances configured every function here is a no-op.
 */

const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };

/** Slash controls forwarded to the instance in the member's channel. */
const FORWARDED = new Set([
  "skip", "pause", "resume", "stop", "volume", "loop", "shuffle", "previous", "seek",
  "clear", "remove", "move", "jump", "autoplay", "leave", "effects"
]);
/** Read-only commands answered from that instance's playback state. */
const INFO = new Set(["queue", "nowplaying"]);
/** Commands whose play request may be dispatched to another instance. */
const PLAY = new Set(["play", "playnext", "playnow", "play_file", "play_spotify", "radio", "station", "podcast", "search", "ai"]);

const ACTION_LOG: Partial<Record<string, ActionType>> = {
  skip: "skip", pause: "pause", resume: "resume", stop: "stop", volume: "volume_change", loop: "loop",
  shuffle: "shuffle", previous: "previous", seek: "seek", clear: "clear", jump: "jump", autoplay: "autoplay",
  leave: "leave", effects: "setting_change"
};

let active: boolean | null = null;
/** Fleet routing runs in the primary once at least one extra instance exists. */
export function fleetActive(): boolean {
  if (active === null) active = isPrimary && fleetEnabled();
  return active;
}

// ------------------------------------------------------------- fleet view

interface FleetSettings {
  bindings: Record<string, string | null>;
  instanceChannels: Record<string, string[]>;
}

/**
 * Bindings and per-instance channel scopes, read fresh (the settings cache
 * can be minutes old after a dashboard edit). `permissionConfig` comes from
 * the permissions work and may not exist yet.
 */
async function fleetSettings(guildId: string): Promise<FleetSettings> {
  if (!DatabaseService.getInstance().isConnected()) return { bindings: {}, instanceChannels: {} };
  const doc = await GuildSettings.findOne({ guildId }, { fleet: 1, permissionConfig: 1 })
    .lean<{ fleet?: { bindings?: Record<string, string | null> }; permissionConfig?: { instanceChannels?: Record<string, unknown> } }>()
    .catch(() => null);
  const instanceChannels: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(doc?.permissionConfig?.instanceChannels ?? {})) {
    if (Array.isArray(value)) instanceChannels[key] = value.filter((id): id is string => typeof id === "string");
  }
  return { bindings: doc?.fleet?.bindings ?? {}, instanceChannels };
}

/** Membership checks for instances Redis doesn't know about, cached 10 min. */
const memberCache = new Map<string, { inGuild: boolean; at: number }>();
async function memberExists(guild: Guild, userId: string): Promise<boolean> {
  if (guild.members.cache.has(userId)) return true;
  const key = `${guild.id}:${userId}`;
  const cached = memberCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.inGuild;
  const inGuild = await guild.members.fetch({ user: userId, cache: false }).then(() => true, () => false);
  memberCache.set(key, { inGuild, at: Date.now() });
  return inGuild;
}

export interface InstanceSnapshot extends RouteCandidate {
  name: string;
  applicationId: string;
  state: LivePlaybackState | null;
}

/** What the primary knows about every configured instance in `guild`. */
export async function fleetSnapshot(guild: Guild): Promise<InstanceSnapshot[]> {
  const settings = await fleetSettings(guild.id);
  const redisOk = await isRedisAvailable().catch(() => false);
  const snapshots: InstanceSnapshot[] = [];

  for (const member of configuredInstances()) {
    const key = String(member.instance);
    const base = {
      instance: member.instance,
      name: member.name,
      applicationId: member.applicationId,
      premium: member.premium,
      boundTo: settings.bindings[key] ?? null,
      allowedChannels: settings.instanceChannels[key] ?? []
    };

    if (member.instance === 1) {
      const queue = DiscordPlayerService.getInstance().getQueue(guild.id);
      const live = queue && !queue.deleted ? queue : null;
      const channel = guild.members.me?.voice.channel ?? null;
      // A guess-the-song round owns the primary: count it as busy wherever it runs.
      const game = isGuessGameQueue(live);
      snapshots.push({
        ...base,
        online: true,
        inGuild: true,
        voiceChannelId: channel?.id ?? null,
        hasTrack: game || Boolean(live?.currentTrack),
        listeners: game ? Math.max(1, listenersIn(channel)) : listenersIn(channel),
        state: null
      });
      continue;
    }

    const [status, state, inSet] = redisOk
      ? await Promise.all([
          getInstanceStatus(member.instance).catch(() => null),
          getInstancePlaybackState(guild.id, member.instance).catch(() => null),
          isInstanceInGuild(member.instance, guild.id).catch(() => false)
        ])
      : [null, null, false];
    const voiceState = guild.voiceStates.cache.get(member.applicationId);
    const voiceChannelId = voiceState?.channelId ?? (state?.isConnected ? (state.voiceChannelId ?? null) : null);
    const online = redisOk ? Boolean(status && status.online !== false) : Boolean(voiceState?.channelId);
    const inGuild =
      inSet || Boolean(voiceState) || guild.members.cache.has(member.applicationId) || (online && (await memberExists(guild, member.applicationId)));
    const channel = voiceChannelId ? guild.channels.cache.get(voiceChannelId) : null;

    snapshots.push({
      ...base,
      online,
      inGuild,
      voiceChannelId,
      hasTrack: Boolean(state?.currentTrack || state?.isPlaying || state?.isPaused),
      listeners: channel?.isVoiceBased() ? listenersIn(channel) : (state?.listeners ?? 0),
      state
    });
  }
  return snapshots;
}

/** The instance (2+) connected to `voiceChannelId`, if any. */
export async function instanceInChannel(guild: Guild, voiceChannelId: string): Promise<number | null> {
  for (const member of configuredInstances()) {
    if (member.instance === 1) continue;
    if (guild.voiceStates.cache.get(member.applicationId)?.channelId === voiceChannelId) return member.instance;
  }
  // Voice states not cached yet: fall back to the instances' published state.
  if (!(await isRedisAvailable().catch(() => false))) return null;
  for (const member of configuredInstances()) {
    if (member.instance === 1) continue;
    const state = await getInstancePlaybackState(guild.id, member.instance).catch(() => null);
    if (state?.isConnected && state.voiceChannelId === voiceChannelId) return member.instance;
  }
  return null;
}

/** One lookup per interaction: the router, the permission gate and forwardSlash all ask. */
const servingMemo = new WeakMap<object, Promise<number | null>>();

/**
 * The other instance (2+) playing in the member's voice channel, or null: no
 * fleet, not in voice, or in the primary's own channel.
 */
export function servingInstance(interaction: CommandInteraction | RepliableInteraction): Promise<number | null> {
  if (!fleetActive() || !interaction.inCachedGuild()) return Promise.resolve(null);
  const memo = servingMemo.get(interaction);
  if (memo) return memo;
  const guild = interaction.guild;
  const voiceId = (interaction.member as GuildMember).voice?.channelId;
  const lookup =
    !voiceId || voiceId === guild.members.me?.voice.channelId ? Promise.resolve(null) : instanceInChannel(guild, voiceId).catch(() => null);
  servingMemo.set(interaction, lookup);
  return lookup;
}

/**
 * For commands only the primary runs in voice (/join, /say, /guess): the
 * refusal to send when another instance already plays in the member's
 * channel, so the primary never joins it on top of that instance.
 */
export async function servedByOtherInstance(interaction: CommandInteraction | RepliableInteraction): Promise<string | null> {
  const instance = await servingInstance(interaction);
  if (!instance || !interaction.inCachedGuild()) return null;
  const channelId = (interaction.member as GuildMember).voice.channelId;
  return `🎧 ${i18n.__mf("fleet.dispatch.servedHere", { bot: `**${instanceName(instance)}**`, channel: `<#${channelId}>` })}`;
}

/** The instance a slash control or info command will be forwarded to (see forwardSlash), or null. */
export async function forwardTarget(interaction: CommandInteraction): Promise<number | null> {
  if (!interaction.isChatInputCommand()) return null;
  const command = interaction.commandName;
  if (!FORWARDED.has(command) && !INFO.has(command)) return null;
  return servingInstance(interaction);
}

async function premiumActive(guildId: string): Promise<boolean> {
  return PremiumGuildService.getInstance().isPremiumGuild(guildId).catch(() => false);
}

// ----------------------------------------------------------------- replies

async function reply(interaction: RepliableInteraction, payload: { content: string; components?: ActionRowBuilder<ButtonBuilder>[] }, ephemeral: boolean) {
  const body = { content: payload.content, components: payload.components ?? [], allowedMentions: NO_MENTIONS };
  noteAnswer(interaction, body);
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply(body);
    else await interaction.reply({ ...body, flags: ephemeral ? EPHEMERAL : undefined });
  } catch (error) {
    console.error("[Fleet] Could not reply:", (error as Error)?.message ?? error);
  }
}

/** A private note even after a public reply was deferred or sent. */
async function privately(interaction: RepliableInteraction, content: string, components: ActionRowBuilder<ButtonBuilder>[] = []) {
  const body = { content, components, flags: EPHEMERAL, allowedMentions: NO_MENTIONS } as const;
  try {
    if (interaction.deferred || interaction.replied) await interaction.followUp(body);
    else await interaction.reply(body);
  } catch (error) {
    console.error("[Fleet] Could not reply:", (error as Error)?.message ?? error);
  }
}

/** The bus never throws into a reply: a database hiccup reads as "didn't answer". */
async function safeSend(options: Parameters<typeof sendToInstance>[0]): Promise<BusResult> {
  try {
    return await sendToInstance(options);
  } catch (error) {
    console.error(`[Fleet] Could not hand ${options.command} to instance ${options.instance}:`, (error as Error)?.message ?? error);
    return { status: "unclaimed" };
  }
}

function resultLine(name: string, result: BusResult, okEmoji: string): string {
  const bot = `**${name}**`;
  switch (result.status) {
    case "completed":
      return `${okEmoji} ${bot} · ${result.message}`;
    case "failed":
      return `⚠️ ${bot} · ${result.message}`;
    case "processing":
      return `⏳ ${i18n.__mf("fleet.dispatch.slow", { bot })}`;
    case "unclaimed":
      return `⚠️ ${i18n.__mf("fleet.dispatch.noAnswer", { bot })}`;
  }
}

/** The voice permissions a refused bot said it lacks (services/dashboardSync `cantJoinOutcome`), or null for another failure. */
function missingIn(result: BusResult): string[] | null {
  const missing = result.status === "failed" ? (result.data as { missing?: unknown } | undefined)?.missing : null;
  return Array.isArray(missing) && missing.length ? missing.map(String) : null;
}

/**
 * `resultLine`, except when the bot could not enter the channel: worded here,
 * for Discord. A bot that may not view a channel is not told its name either,
 * so its own words said "#___hidden___" (2026-12-30), and it is that bot, not
 * the main one, that has to be let in.
 */
function answerLine(instance: number, result: BusResult, okEmoji: string, channelId: string | undefined): string {
  const name = instanceName(instance);
  const missing = missingIn(result);
  if (!missing || !channelId) return resultLine(name, result, okEmoji);
  const applicationId = configuredInstances().find((i) => i.instance === instance)?.applicationId;
  const bot = applicationId ? `<@${applicationId}>` : `**${name}**`;
  return `⚠️ **${name}** · ${cantJoinMessage(`<#${channelId}>`, missing)}${cantJoinHint(missing, bot)}`;
}

/** Records that the bot could not enter the channel, with what it lacks, as the main bot does for itself. */
function noteCantJoin(interaction: RepliableInteraction, result: BusResult): void {
  const missing = missingIn(result);
  if (missing) noteRefusal(interaction, "cantJoin", missing.join(","));
}

// -------------------------------------------------------------- dispatch

export interface DispatchRequest {
  interaction: RepliableInteraction<"cached">;
  query: string;
  next?: boolean;
  searchEngine?: SearchQueryType;
  ephemeral?: boolean;
  /** /playnow: skip the current song once queued next. */
  now?: boolean;
  /** /play: the song goes before what autoplay chose by itself (utils/playOverAutoplay.ts). */
  overAutoplay?: boolean;
  /** /radio: turn autoplay on afterwards; a RadioRequest also starts that radio session. */
  radio?: boolean | import("../radio").RadioRequest;
  /** Several songs (a saved collection, history picks): `query` is the first, these follow it on the same instance. */
  collection?: { name: string; tracks: BusCollectionTrack[] };
  /**
   * The interaction's message isn't ours to edit (a menu on another message):
   * answer only with a private follow-up once the instance has answered.
   */
  followUp?: boolean;
  /** Filled in when the request was handed to another instance: whether that instance played it. */
  outcome?: { handedOff: boolean };
  /**
   * The reply so far is the private "join a voice channel" notice (utils/playFlow
   * `awaitVoiceJoin`): a refusal is written over it instead of sent after it.
   */
  overNotice?: boolean;
}

/**
 * Route a play request: returns false when the primary should play it (the
 * caller continues as before), true when it was handed to another instance
 * or refused (the reply is sent here).
 */
export async function dispatchPlay(request: DispatchRequest): Promise<boolean> {
  if (!fleetActive()) return false;
  const { interaction } = request;
  const guild = interaction.guild;
  const voice = (interaction.member as GuildMember | null)?.voice?.channel ?? null;
  const query = request.query.trim();
  if (!voice || !query) return false;
  if (guild.members.me?.voice.channelId === voice.id) return false;

  const snapshot = await fleetSnapshot(guild);
  const premium = snapshot.some((s) => s.premium) ? await premiumActive(guild.id) : false;
  const decision = chooseInstance({ voiceChannelId: voice.id, candidates: snapshot, premiumActive: premium });

  if (decision.kind === "instance" && decision.instance === 1) return false;
  if (decision.kind === "none") {
    await refuse(interaction, voice, snapshot, premium, Boolean(request.overNotice));
    return true;
  }
  await handOff(request, decision.instance, voice);
  return true;
}

async function handOff(request: DispatchRequest, instance: number, voice: VoiceBasedChannel): Promise<void> {
  const { interaction } = request;
  const name = instanceName(instance);
  const ephemeral = Boolean(request.ephemeral);
  const followUp = Boolean(request.followUp);
  if (!followUp) {
    if (!interaction.deferred && !interaction.replied) {
      const late = await interaction.deferReply(ephemeral ? { flags: EPHEMERAL } : {}).then(
        () => false,
        (error) => (console.error(error), isExpiredInteraction(error))
      );
      // The member was told the command failed and types it again (as in utils/playFlow `enqueueFor`).
      if (late) return noteRefusal(interaction, "late");
    }
    await reply(interaction, { content: `🔊 ${i18n.__mf("fleet.dispatch.joining", { bot: `**${name}**`, channel: `<#${voice.id}>` })}` }, ephemeral);
  }

  const result = await safeSend({
    guildId: interaction.guildId,
    instance,
    command: "play",
    params: {
      query: request.query.trim(),
      voiceChannelId: voice.id,
      textChannelId: interaction.channelId ?? undefined,
      next: request.next || undefined,
      now: request.now || undefined,
      overAutoplay: request.overAutoplay || undefined,
      autoplay: request.radio ? true : undefined,
      radio: typeof request.radio === "object" ? { ...request.radio } : undefined,
      source: request.searchEngine === QueryType.SOUNDCLOUD_SEARCH ? "soundcloud" : undefined,
      savedCollection: request.collection
        ? {
            name: request.collection.name,
            tracks: request.collection.tracks.map(({ title, author, url, thumbnail, duration }) => ({ title, author, url, thumbnail, duration }))
          }
        : undefined,
      locale: currentLocale()
    },
    user: { id: interaction.user.id, username: interaction.user.username },
    // A play searches, may expand a playlist and joins voice.
    timeoutMs: 25_000
  });

  if (request.outcome) request.outcome.handedOff = result.status === "completed";
  noteCantJoin(interaction, result);
  let content = answerLine(instance, result, "🎶", voice.id);
  if (result.status === "completed" && request.radio) content += `\n-# 📻 ${i18n.__("player.autoplayEnabled")}`;
  // A private follow-up is a message of its own: its first text stays.
  if (followUp) return void (await privately(interaction, content));
  await reply(interaction, { content }, ephemeral);

  const track = result.status === "completed" ? (result.data as { track?: string } | undefined)?.track : undefined;
  if (!track) return;
  const loadingContent = `${content}\n-# ⏳ ${i18n.__("play.slowStart")}`;
  const isLoading = async () =>
    (await getInstancePlaybackState(interaction.guildId, instance).catch(() => null))?.loading === track;
  void noteSlowStart(interaction, isLoading, (loading) => reply(interaction, { content: loading ? loadingContent : content }, ephemeral));
}

/**
 * /247 for the channel another instance serves: that instance turns its own
 * 24/7 on or off (the caller already checked the Premium entitlement).
 */
export async function handStay247(
  interaction: ChatInputCommandInteraction<"cached">,
  instance: number,
  enabled: boolean
): Promise<void> {
  const channel = interaction.channel;
  const voiceChannelId = (interaction.member as GuildMember).voice.channelId ?? undefined;
  await interaction.deferReply().catch(console.error);
  const result = await safeSend({
    guildId: interaction.guildId,
    instance,
    command: "stay247",
    params: {
      enabled,
      voiceChannelId,
      textChannelId: channel && !channel.isThread() ? channel.id : undefined,
      locale: currentLocale()
    },
    user: { id: interaction.user.id, username: interaction.user.username }
  });
  noteCantJoin(interaction, result);
  await reply(interaction, { content: answerLine(instance, result, "🌙", voiceChannelId) }, false);
}

/**
 * /follow, typed in the primary. The primary never reads presences (its
 * intent needs Discord's review), so listen along runs on a fleet instance
 * with the Presence Intent (PRESENCE_INTENT_INSTANCES) that is in this
 * server. Start goes to the one `pickFollowInstance` chooses; stop goes to
 * the one following here (its Redis marker) or, with no marker (Redis down,
 * marker lost), to every such instance connected in this server. Always
 * answers, privately.
 */
export async function dispatchFollow(interaction: ChatInputCommandInteraction<"cached">, enabled: boolean): Promise<void> {
  const guild = interaction.guild;
  const voice = (interaction.member as GuildMember).voice.channel;
  const presence = presenceInstances();
  if (!fleetActive() || presence.length === 0) {
    await privately(interaction, `🎧 ${i18n.__(enabled ? "follow.unavailable" : "follow.notFollowing")}`);
    return;
  }

  let targets: number[];
  if (enabled) {
    if (!voice) {
      await privately(interaction, `🎧 ${i18n.__mf("follow.notInVoice", { command: mention("follow", "start") })}`);
      return;
    }
    const snapshot = await fleetSnapshot(guild);
    const premium = snapshot.some((s) => s.premium) ? await premiumActive(guild.id) : false;
    const route = pickFollowInstance({ voiceChannelId: voice.id, candidates: snapshot, presence, premiumActive: premium });
    if (route.kind === "blocked") {
      await privately(
        interaction,
        `🎧 ${i18n.__mf("follow.blocked", { bot: `**${instanceName(route.instance)}**`, leave: mention("leave"), command: mention("follow", "start") })}`
      );
      return;
    }
    if (route.kind === "none") {
      const missing = missingInstances(
        snapshot.filter((s) => presence.includes(s.instance)),
        premium
      ).filter((s) => inviteUrl(s.instance, guild.id));
      const bots = listFormat(missing.map((s) => `**${s.name}**`));
      const canInvite = interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);
      const content = !missing.length
        ? i18n.__("follow.noneFree")
        : i18n.__mf(canInvite ? "follow.inviteFree" : "follow.askAdmin", { bots });
      await privately(interaction, `🎧 ${content}`, missing.length ? [inviteRow(missing, guild.id)] : []);
      return;
    }
    targets = [route.instance];
  } else {
    const marker = await readFollowMarker(guild.id);
    targets = marker
      ? [marker.instance]
      : (await fleetSnapshot(guild)).filter((s) => presence.includes(s.instance) && s.online && s.voiceChannelId).map((s) => s.instance);
    if (targets.length === 0) {
      await privately(interaction, `🎧 ${i18n.__("follow.notFollowing")}`);
      return;
    }
  }

  await interaction.deferReply({ flags: EPHEMERAL }).catch(console.error);
  const results = await Promise.all(
    targets.map(async (instance) => ({
      instance,
      result: await safeSend({
        guildId: guild.id,
        instance,
        command: "follow",
        params: {
          enabled,
          voiceChannelId: voice?.id,
          textChannelId: interaction.channelId ?? undefined,
          locale: currentLocale()
        },
        user: { id: interaction.user.id, username: interaction.user.username },
        // Starting joins voice and matches the first song.
        timeoutMs: 25_000
      })
    }))
  );
  // Stop asked of several: the one that was following answers.
  const answer = results.find((r) => r.result.status === "completed") ?? results[0];
  await reply(interaction, { content: resultLine(instanceName(answer.instance), answer.result, "🎧") }, true);
}

/** No instance can take the channel: say who is busy where, offer the missing bots. */
async function refuse(
  interaction: RepliableInteraction<"cached">,
  voice: VoiceBasedChannel,
  snapshot: InstanceSnapshot[],
  premium: boolean,
  overNotice: boolean
) {
  // The command still succeeds: without this the telemetry shows music that played.
  noteRefusal(interaction, "noBotFree");
  const lines = [`🎧 ${i18n.__mf("fleet.dispatch.noneFree", { channel: `<#${voice.id}>` })}`];
  for (const s of snapshot) {
    if (!s.inGuild) continue;
    const bot = `**${s.name}**`;
    if (!s.online) lines.push(`• ${i18n.__mf("fleet.dispatch.offline", { bot })}`);
    else if (s.voiceChannelId && s.voiceChannelId !== voice.id && s.hasTrack && s.listeners > 0) {
      lines.push(`• ${i18n.__mf("fleet.dispatch.busyIn", { bot, channel: `<#${s.voiceChannelId}>` })}`);
    } else if (s.allowedChannels.length > 0 && !s.allowedChannels.includes(voice.id)) {
      lines.push(`• ${i18n.__mf("fleet.dispatch.notAllowed", { bot })}`);
    }
  }

  // Bots the server never added: the usual reason nobody can come.
  const missing = missingInstances(snapshot, premium).filter((s) => inviteUrl(s.instance, interaction.guildId));
  const bots = listFormat(missing.map((s) => `**${s.name}**`));
  const canInvite = interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);
  const components = missing.length ? [inviteRow(missing, interaction.guildId)] : [];

  if (missing.length && canInvite) {
    lines.push("", `➕ ${i18n.__mf("fleet.dispatch.inviteFree", { bots })}`);
  } else if (missing.length) {
    lines.push("", `🔑 ${i18n.__mf("fleet.dispatch.askAdmin", { bots })}`);
  }
  // Only once the Premium bots exist (claims follow production).
  if (!premium && snapshot.some((s) => s.premium)) lines.push(`-# 💎 ${i18n.__("fleet.dispatch.premium")}`);

  if (overNotice) await reply(interaction, { content: lines.join("\n"), components }, true);
  else {
    // A public reply deferred and not answered yet (the AI commands defer before routing)
    // would stay "thinking…" in the channel: the refusal is private.
    if (interaction.deferred && !interaction.replied) await interaction.deleteReply().catch(() => undefined);
    await privately(interaction, lines.join("\n"), components);
  }

  // The member can't add bots: tell the channel once in a while so a manager sees it.
  if (missing.length && !canInvite && shouldPostNotice(interaction.guildId)) {
    const content = `🎧 ${i18n.__mf("fleet.dispatch.publicNotice", { user: `<@${interaction.user.id}>`, channel: `<#${voice.id}>`, bots })}`;
    await interaction.followUp({ content, components, allowedMentions: NO_MENTIONS }).catch((error) => {
      console.warn("[Fleet] Could not post the missing-bots notice:", (error as Error)?.message ?? error);
    });
  }
}

/** "Bypass 2, Bypass 3 and Bypass 4" in the member's language. */
function listFormat(items: string[]): string {
  try {
    return new Intl.ListFormat(currentLocale(), { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

/** One "Add Bypass N" button per missing bot, then the dashboard page that adds them one after another. */
function inviteRow(missing: InstanceSnapshot[], guildId: string): ActionRowBuilder<ButtonBuilder> {
  const buttons = missing.slice(0, 4).map((s) =>
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setURL(inviteUrl(s.instance, guildId)!)
      .setEmoji("➕")
      .setLabel(i18n.__mf("fleet.dispatch.add", { bot: s.name }))
  );
  if (missing.length > 1) {
    buttons.push(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setURL(botSiteLink(SITE_URL, `/servers/${guildId}`, "fleet"))
        .setEmoji("🎛️")
        .setLabel(i18n.__("fleet.dispatch.addAll"))
    );
  }
  return new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
}

/** Public "add the other bots" notices: at most one per server every 6 hours. */
const NOTICE_EVERY_MS = 6 * 60 * 60 * 1000;
const lastNotice = new Map<string, number>();
function shouldPostNotice(guildId: string, now = Date.now()): boolean {
  const last = lastNotice.get(guildId);
  if (last && now - last < NOTICE_EVERY_MS) return false;
  lastNotice.set(guildId, now);
  return true;
}

// ------------------------------------------------------- forwarded slash

/**
 * A guess-the-song round blocks music commands in the primary, but a member
 * in another voice channel is routed to another instance: let those through.
 */
export async function routesAwayFromPrimary(interaction: CommandInteraction, commandName: string): Promise<boolean> {
  if (!fleetActive() || !interaction.inCachedGuild()) return false;
  // Controls only leave the primary when an instance plays in the member's channel.
  if (FORWARDED.has(commandName) || INFO.has(commandName)) return Boolean(await forwardTarget(interaction));
  if (!interaction.isContextMenuCommand() && !PLAY.has(commandName)) return false;
  // Play requests from another channel are routed (dispatchPlay) to a free instance.
  const voiceId = (interaction.member as GuildMember).voice?.channelId;
  return Boolean(voiceId && voiceId !== interaction.guild.members.me?.voice.channelId);
}

type BusRequest = { command: BusCommand; params?: BotCommandParams } | { info: true } | { error: string };

/** Slash options → bus command for the instance (positions are 1-based in Discord, 0-based on the bus). */
async function toBusRequest(interaction: ChatInputCommandInteraction<"cached">, state: LivePlaybackState | null): Promise<BusRequest> {
  const name = interaction.commandName;
  const options = interaction.options;
  switch (name) {
    case "skip":
      return options.getBoolean("force") ? { command: "skip", params: { force: true } } : { command: "skip" };

    case "pause":
    case "resume":
    case "stop":
    case "shuffle":
    case "previous":
    case "clear":
    case "leave":
      return { command: name };

    case "volume": {
      const volume = options.getInteger("volume");
      if (volume === null) return { info: true };
      const settings = await GuildSettingsService.getInstance().getSettings(interaction.guildId);
      const max = settings.maxVolume ?? 100;
      if (volume < 0 || volume > max) return { error: `❌ ${i18n.__mf("volume.errorRange", { max })}` };
      return { command: "volume", params: { volume } };
    }

    case "loop": {
      const order = ["off", "track", "queue"] as const;
      const requested = options.getString("mode") as (typeof order)[number] | null;
      const current = state?.loopMode ?? "off";
      return { command: "loop", params: { loopMode: requested ?? order[(order.indexOf(current) + 1) % order.length] } };
    }

    case "seek": {
      const { parseTimeToMs } = await import("../../commands/seek");
      const ms = parseTimeToMs(options.getString("time", true));
      if (ms === null) return { error: i18n.__("seek.errorInvalidTime") };
      return { command: "seek", params: { position: ms } };
    }

    case "remove": {
      const slot = options.getString("slot") ?? "";
      const positions = slot.split(",").map((part) => Number(part.trim()));
      if (!slot.trim() || positions.some((n) => !Number.isInteger(n) || n < 1)) {
        return { error: i18n.__mf("remove.usageReply", { prefix: "/" }) };
      }
      return { command: "remove", params: { positions: positions.map((n) => n - 1) } };
    }

    case "move": {
      const from = options.getInteger("movefrom");
      const to = options.getInteger("moveto");
      if (!from || !to || from < 1 || to < 1) return { error: i18n.__mf("move.usagesReply", { prefix: "/" }) };
      // A target past the end means "last", as /move does on the primary.
      const last = state?.queueSize ? state.queueSize : to;
      return { command: "move", params: { from: from - 1, to: Math.min(to, last) - 1 } };
    }

    case "jump": {
      const position = options.getInteger("position", true);
      if (position < 1) return { error: i18n.__mf("fleet.bus.badPosition", { max: Math.max(1, state?.queueSize ?? 1) }) };
      return { command: "skipto", params: { position: position - 1 } };
    }

    case "autoplay": {
      const enabled = options.getBoolean("enabled") ?? !state?.autoplay;
      if (options.getBoolean("default")) {
        if (!(interaction.member as GuildMember).permissions.has(PermissionFlagsBits.ManageGuild)) {
          return { error: `🔒 ${i18n.__("language.needManage")}` };
        }
        await GuildSettingsService.getInstance().updateSettings(interaction.guildId, { autoplay: enabled });
      }
      return { command: "autoplay", params: { enabled } };
    }

    case "effects": {
      const sub = options.getSubcommand();
      if (sub === "list") return { info: true };
      if (sub === "clear") return { command: "filter", params: { name: "clear" } };
      if (sub === "bassboost") {
        const level = (options.getString("level") || "medium") as NonNullable<BotCommandParams["level"]>;
        return { command: "filter", params: { name: "bassboost", level } };
      }
      const enabled = options.getBoolean("enabled");
      return { command: "filter", params: { name: sub, ...(enabled === null ? {} : { enabled }) } };
    }
  }
  return { error: `⚠️ ${i18n.__("router.error")}` };
}

function effectLabel(effect: string): string {
  if (effect === "bassboost") return i18n.__("fleet.bus.bassBoostName");
  return EFFECT_FILTERS[effect] ? i18n.__(`effects.${effect}.name`) : effect;
}

/** Position now, interpolated from the published state. */
function positionOf(state: LivePlaybackState): number {
  const elapsed = state.isPlaying && !state.isPaused ? Date.now() - state.positionAt : 0;
  const position = state.currentPosition + Math.max(0, elapsed);
  const duration = state.currentTrack?.durationMs ?? 0;
  return duration > 0 ? Math.min(position, duration) : position;
}

/** /queue, /nowplaying, /volume and /effects list for another instance, from its playback state. */
function describe(interaction: ChatInputCommandInteraction<"cached">, name: string, state: LivePlaybackState | null): string {
  const bot = `**${name}**`;
  const command = interaction.commandName;
  if (!state?.isConnected) return `🔇 ${i18n.__mf("fleet.info.nothing", { bot })}`;

  if (command === "volume") return i18n.__mf("volume.currentVolume", { volume: state.volume });
  if (command === "effects") {
    const effects = state.filters ?? [];
    return `🎛️ ${bot} · ${effects.length ? effects.map(effectLabel).join(", ") : i18n.__("effects.list.empty")}`;
  }

  const lines = [`🎶 ${i18n.__mf("fleet.info.header", { bot, channel: `<#${state.voiceChannelId}>` })}`];
  const track = state.currentTrack;
  if (!track) {
    lines.push(i18n.__("player.nothingPlaying"));
  } else {
    const title = isHttpUrl(track.url) ? `[${linkLabel(track.title, 80)}](${track.url})` : safeText(track.title, 80);
    const time = track.durationMs
      ? `\`${formatDuration(positionOf(state))} / ${formatDuration(track.durationMs)}\``
      : isLiveTrack({ url: track.url, durationMS: 0 })
        ? `🔴 ${i18n.__("player.live")}`
        : `\`${formatDuration(positionOf(state))}\``;
    lines.push(`${state.isPaused ? "⏸" : "▶"} ${title} · ${safeText(track.author, 50)} · ${time}`);
  }

  if (command === "queue" && state.queue.length > 0) {
    lines.push("", `**${i18n.__("fleet.info.upNext")}**`);
    state.queue.slice(0, 10).forEach((t, i) => {
      lines.push(`${i + 1}. ${safeText(t.title, 70)} · ${safeText(t.author, 40)}${t.duration ? ` \`${t.duration}\`` : ""}`);
    });
    if (state.queueSize > 10) lines.push(`-# ${i18n.__mf("fleet.info.more", { count: state.queueSize - 10 })}`);
  }
  if (state.textChannelId) lines.push(`-# ${i18n.__mf("fleet.info.card", { channel: `<#${state.textChannelId}>` })}`);
  return lines.join("\n");
}

/**
 * A control or info command typed in the primary while the member's voice
 * channel is served by another instance: run it there (through the bus) and
 * answer with its result. Returns true when handled.
 */
export async function forwardSlash(interaction: ChatInputCommandInteraction<"cached">): Promise<boolean> {
  if (!fleetActive()) return false;
  const command = interaction.commandName;
  if (!FORWARDED.has(command) && !INFO.has(command)) return false;

  const guild = interaction.guild;
  const instance = await forwardTarget(interaction);
  if (!instance) return false;

  const name = instanceName(instance);
  const state = await getInstancePlaybackState(guild.id, instance).catch(() => null);

  // The server's rule for the command, judged against that instance's session
  // (Bot.guildGate leaves forwarded commands to this check): alone with that
  // bot, requester of its current song, owner of the songs /remove targets.
  const member = interaction.member as GuildMember;
  const userId = interaction.user.id;
  const ownsAt = (position: number) => state?.queue[position - 1]?.requestedBy?.id === userId;
  let isRequester: boolean | undefined;
  if (command === "skip") isRequester = state?.currentTrack?.requestedBy?.id === userId;
  if (command === "remove") {
    const slots = (interaction.options.getString("slot") ?? "").split(",").map((part) => Number(part.trim()));
    isRequester = slots.length > 0 && slots.every((n) => Number.isInteger(n) && n >= 1 && ownsAt(n));
  }
  const channel = member.voice.channel;
  const aloneWithBot = listenersIn(channel) === 1;
  // /skip force answers to the DJ rule, as in commands/skip.ts, not the skip rule.
  const forced = command === "skip" && interaction.options.getBoolean("force") === true;
  const refusal = forced
    ? (await djVerdict(interaction, "skip")).ok
      ? null
      : `🔒 ${i18n.__("skip.forceNeedsDj")}`
    : await forwardedCommandGate(interaction, { aloneWithBot, isRequester });
  if (refusal) {
    await reply(interaction, { content: refusal }, true);
    return true;
  }

  if (INFO.has(command)) {
    await reply(interaction, { content: describe(interaction, name, state) }, false);
    return true;
  }

  const request = await toBusRequest(interaction, state);
  if ("error" in request) {
    await reply(interaction, { content: request.error }, true);
    return true;
  }
  if ("info" in request) {
    await reply(interaction, { content: describe(interaction, name, state) }, false);
    return true;
  }

  const result = await runOnInstance(interaction, instance, request, "🎛️");
  const action = ACTION_LOG[command];
  if (action && result.status === "completed") {
    await logAction(guild, interaction.user, action, `${name}: ${result.message}`);
  }
  return true;
}

/**
 * Run a bus command on the instance `instance` for the member behind a slash
 * command, and answer with its result line (`okEmoji` on success).
 * `timeoutMs`: how long the work may take there (the bus waits 8 s unless
 * told); `ephemeral`: the answer is for the member only.
 */
export async function runOnInstance(
  interaction: ChatInputCommandInteraction<"cached">,
  instance: number,
  request: { command: BusCommand; params?: BotCommandParams },
  okEmoji: string,
  options: { timeoutMs?: number; ephemeral?: boolean } = {}
): Promise<BusResult> {
  await interaction.deferReply(options.ephemeral ? { flags: EPHEMERAL } : {}).catch(console.error);
  const result = await safeSend({
    guildId: interaction.guildId,
    instance,
    command: request.command,
    params: { ...request.params, locale: currentLocale() },
    user: { id: interaction.user.id, username: interaction.user.username },
    timeoutMs: options.timeoutMs
  });
  await reply(interaction, { content: resultLine(instanceName(instance), result, okEmoji) }, Boolean(options.ephemeral));
  return result;
}
