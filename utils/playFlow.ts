import { GuildQueue, SearchQueryType, Track } from "discord-player";
import {
  ChannelType,
  ContainerBuilder,
  Guild,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  RepliableInteraction,
  TextChannel,
  VoiceBasedChannel,
  VoiceChannel
} from "discord.js";
import { DiscordPlayerService, isGuessGameQueue, PlayError, PlayResult, QueueMetadata } from "../services/discordPlayer";
import { DispatchRequest, dispatchPlay } from "../services/fleet/dispatcher";
import { mention } from "../structs/commandRegistry";
import { GuildSettingsService } from "../services/guildSettings";
import { targetKbps } from "../services/audioEncoder";
import { getPlaybackSettings, getQualityBadge } from "./audioSettings";
import { isExpiredInteraction, wasAutoAcked } from "./ackGuard";
import { formatDuration, isHttpUrl, linkLabel, safeText } from "./format";
import { isLiveTrack } from "../services/sourceQueries";
import { i18n } from "./i18n";
import { hasPremiumFeature, premiumFeaturesOf, type PremiumFeature } from "./premiumCheck";
import { listenersIn } from "./queue";
import { isChannelAllowedForInstance } from "../shared/permissions";
import { canUse, denialMessage, permissionConfigFor } from "./permissions";
import { noteRefusal, noteWait } from "../services/telemetry/events";
import { replaceVoiceWait, waitForVoiceJoin } from "../services/voiceJoin";
import { MAX_QUEUE_SIZE_SETTING, queueCapFor } from "../shared/queueLimits";
import { cutOffSong } from "./cutOff";
import { autoplayMakesWay, isAutoplayPick, isAutoplayTrack, isPriorityTrack, QueuePlacement } from "./queueOrder";

const V2 = MessageFlags.IsComponentsV2;

/**
 * How long music asked for from outside voice waits for its member to join a
 * channel. The notice names it in minutes (`play.joinToPlay`), and the
 * translations are worded for this number (Arabic says "minutes" one way
 * for 3 to 10 and another above; most languages differ for 1): read them
 * again when it changes. Discord takes answers for 15 minutes, and finding
 * the song needs some of them.
 */
export const JOIN_WAIT_MS = 10 * 60_000;

/** How long after a command its answer may still change (Discord: 15 minutes), less the time the song needs. */
const LAST_WAIT_ENDS_MS = 14 * 60_000;

export interface PlayRequest {
  interaction: RepliableInteraction<"cached">;
  query: string;
  next?: boolean;
  searchEngine?: SearchQueryType;
  /** Reply privately (used by context menus so the channel only sees the panel). */
  ephemeral?: boolean;
  /** /playnow: skip the current song once this is queued next (applied by a fleet instance it is handed to). */
  now?: boolean;
  /**
   * /radio: autoplay on afterwards; a RadioRequest also starts that radio
   * session (station anchors, AI batch). Applied by a fleet instance it is
   * handed to as well.
   */
  radio?: boolean | import("../services/radio").RadioRequest;
  /**
   * Called once this bot is to play the request and the member is where it
   * will play, right before anything is queued; false ends it (it has said
   * why). What a command checks about the current session goes here: before
   * a wait, that session may be another one.
   */
  confirm?: () => Promise<boolean>;
  /** Play here, skipping fleet routing: the caller already routed the request. */
  local?: boolean;
  /** A fleet instance's answer comes as a private follow-up (the reply is no place for it: see DispatchRequest). */
  followUp?: boolean;
  /** Set when fleet routing handed the request to another instance and it played there. */
  outcome?: { handedOff: boolean };
  /** What to call the request in a refusal, when the query is no words of the member's (`EnqueueReplies.label`). */
  label?: string;
  /** What to try when nothing was found, in place of the search advice (`EnqueueReplies.hint`). */
  hint?: string;
}

/**
 * Why the play pipeline refused a request before (or instead of) queueing
 * anything. Failures from the player itself (too long, duplicate, queue
 * full, extractor errors) stay `PlayError`s from services/discordPlayer.ts.
 */
export type PlayRejectCode =
  /** The requester is not in a voice channel (and none was chosen). */
  | "notInVoice"
  /** Nothing to search for. */
  | "emptyQuery"
  /** The player is still starting up. */
  | "initializing"
  /** The bot is playing for listeners in another channel. detail: channelId, channelName */
  | "botBusy"
  /** The bot lacks View/Connect/Speak in the target channel. detail: channelId, channelName, missing (see missingVoicePermissions) */
  | "cantJoin"
  /** The server restricts music to other voice channels. */
  | "channelNotAllowed"
  /** Nothing to queue was found. detail: message (already localized), when the lookup has its own words for it */
  | "noResults"
  /** The requester is on the server's blacklist. */
  | "blacklisted"
  /** An admin turned the command off. detail: name */
  | "commandDisabled"
  /** A guess-the-song game owns the player in this server. */
  | "gameRunning"
  /** The server's "play" rule refuses this member. detail: message (already localized) */
  | "noPermission";

export class PlayRejection extends Error {
  constructor(public readonly code: PlayRejectCode, public readonly detail: Record<string, string> = {}) {
    super(code);
    this.name = "PlayRejection";
  }
}

/** How a channel is named in a refusal: a mention in Discord, a plain name elsewhere. */
export type ChannelLabel = (channelId: string, channelName: string) => string;
const mentionChannel: ChannelLabel = (channelId) => `<#${channelId}>`;

/**
 * Why a link gave nothing to play, when the lookup knows (PlayError
 * "noResults" detail `reason`, and `site` for a yt-dlp site): a Twitch
 * channel that is offline, a web page that is no audio, a Tidal mix…
 */
const LINK_REFUSALS = new Set(["offline", "protected", "signIn", "blocked", "browserCheck", "unavailable", "notAudio", "hls", "unreachable", "empty", "tidalMix", "spotifyPrivate", "spotifyPersonal"]);

/**
 * Why tracks of unknown length were refused under a server's length limit of
 * `maxMs`: podcast episodes (`kind` "episode", the default) or recordings of
 * a yt-dlp site (`kind` "recording": a Bandcamp album's songs are listed
 * without lengths). PlayError "unknownLength" carries `kind` in its detail.
 */
export function unknownLengthMessage(maxMs: number, kind: unknown = "episode"): string {
  const key = kind === "recording" ? "play.unknownLength" : "podcasts.unknownLength";
  return `⏱️ ${i18n.__mf(key, { max: formatDuration(maxMs) })}`;
}

/** Localized message for a play failure. */
export function playErrorMessage(error: unknown, query: string): string {
  if (error instanceof PlayError) {
    switch (error.code) {
      case "noResults": {
        const reason = String(error.detail.reason ?? "");
        if (LINK_REFUSALS.has(reason)) return `🔍 ${i18n.__mf(`play.linkRefused.${reason}`, { site: String(error.detail.site ?? "") })}`;
        return `🔍 ${i18n.__mf("play.noResults", { query: `\`${safeText(query, 80)}\`` })}`;
      }
      case "tooLong":
        return `⏱️ ${i18n.__mf("play.tooLong", { max: formatDuration(Number(error.detail.max)) })}`;
      case "unknownLength":
        return unknownLengthMessage(Number(error.detail.max), error.detail.kind);
      case "duplicate":
        return `🔁 ${i18n.__mf("play.duplicate", { title: safeText(String(error.detail.title), 80) })}`;
      case "queueFull":
        return queueFullMessage(error.detail);
    }
  }
  const message = String((error as Error)?.message || "").toLowerCase();
  if (message.includes("no results") || message.includes("no result")) {
    return `🔍 ${i18n.__mf("play.noResults", { query: `\`${safeText(query, 80)}\`` })}`;
  }
  if (message.includes("sign in") && message.includes("age")) return `🔞 ${i18n.__("play.ageRestricted")}`;
  if (message.includes("age")) return `🔞 ${i18n.__("play.ageRestricted")}`;
  if (message.includes("private")) return `🔒 ${i18n.__("play.private")}`;
  if (message.includes("unavailable")) return `🚫 ${i18n.__("play.unavailable")}`;
  return `⚠️ ${i18n.__mf("play.genericError", { error: safeText((error as Error)?.message || "unknown error", 150) })}`;
}

/** The queue limit for one member's adds, and whether the Founder perk raised it. */
export interface MemberQueueCap {
  cap: number;
  /** The server's own limit. */
  serverCap: number;
  biggerQueue: boolean;
}

/**
 * The queue limit for a member's adds in a server: the server's, raised for
 * Founders (shared/queueLimits). Throws the queueFull PlayError when the
 * running queue `live` has no room left for them. `biggerQueue` is the
 * member's perk when the caller already read it; else it is looked up.
 */
export async function queueRoomFor(
  memberId: string,
  guildId: string,
  live: { tracks: { size: number } } | null,
  biggerQueue?: boolean
): Promise<MemberQueueCap> {
  const serverCap = (await GuildSettingsService.getInstance().getSettings(guildId)).maxQueueSize;
  const bigger = biggerQueue ?? (await hasPremiumFeature(memberId, "bigger_queue").catch(() => false));
  const limit = { cap: queueCapFor(serverCap, bigger), serverCap, biggerQueue: bigger };
  if (live && live.tracks.size >= limit.cap) throw queueFullError(limit);
  return limit;
}

/** The perks a /play reads, all in one lookup. */
const PLAY_PERKS: readonly PremiumFeature[] = ["bigger_queue", "longer_songs", "priority_queue"];

/**
 * "The queue is full" for a member, with what would make room: admins can
 * raise a limit below the highest one, and Founders get more on a server
 * that kept the default or above (said only to members it would help).
 */
export function queueFullError({ cap, serverCap, biggerQueue }: MemberQueueCap): PlayError {
  const founderCap = queueCapFor(serverCap, true);
  return new PlayError("queueFull", {
    max: cap,
    settingMax: cap < MAX_QUEUE_SIZE_SETTING ? MAX_QUEUE_SIZE_SETTING : 0,
    founderMax: !biggerQueue && founderCap > cap ? founderCap : 0
  });
}

function queueFullMessage(detail: Record<string, string | number>): string {
  const parts = [`📜 ${i18n.__mf("play.queueFull", { max: detail.max })}`];
  if (Number(detail.settingMax) > 0) parts.push(i18n.__mf("play.queueFullRaise", { command: "`/settings queue`", max: detail.settingMax }));
  if (Number(detail.founderMax) > 0) parts.push(i18n.__mf("play.queueFullFounder", { max: detail.founderMax }));
  return parts.join(" ");
}

/**
 * What a playlist that did not fit in the queue still got: "Added 120 of 300
 * songs: the queue is full (500 songs)." Null when everything fit.
 */
export function queueFullNote(result: Pick<PlayResult, "overflow" | "added">, max: number): string | null {
  if (!result.overflow) return null;
  return result.overflow.total !== null
    ? i18n.__mf("play.queueFullPartial", { added: result.added, total: result.overflow.total, max })
    : i18n.__mf("play.queueFullPartialRest", { added: result.added, max });
}

/**
 * What to try after a search for `query` found nothing, as a Discord subtext
 * line: other words for a typed search, a link that works for a link. For
 * answers in Discord only (the web player shows the bare message).
 */
export function noResultsHint(query: string): string {
  const key = isHttpUrl(query.trim()) ? "play.noResultsLinkHint" : "play.noResultsWordsHint";
  return `-# 💡 ${i18n.__(key)}`;
}

/** What the bot needs in a voice channel to play there, by the names Discord's channel settings use. */
const VOICE_PERMISSIONS = [
  ["View Channel", PermissionFlagsBits.ViewChannel],
  ["Connect", PermissionFlagsBits.Connect],
  ["Speak", PermissionFlagsBits.Speak]
] as const;

/** The voice permissions `perms` lacks (all of them when the bot's permissions there are unknown). */
export function missingVoicePermissions(perms: { has(flag: bigint): boolean } | null | undefined): string[] {
  return VOICE_PERMISSIONS.filter(([, flag]) => !perms?.has(flag)).map(([name]) => name);
}

/** The names of `VOICE_PERMISSIONS` as Discord's channel settings show them in each language. */
const VOICE_PERMISSION_KEYS: Record<string, string> = {
  "View Channel": "play.voicePermission.view",
  Connect: "play.voicePermission.connect",
  Speak: "play.voicePermission.speak"
};

/** Missing voice permissions (`missingVoicePermissions`) as people read them: "View Channel, Connect". */
function permissionNames(missing: readonly string[]): string {
  return missing.map((name) => i18n.__(VOICE_PERMISSION_KEYS[name])).join(", ");
}

/** "I can't get into <channel>", naming the permissions it lacks (`missingVoicePermissions`). */
export function cantJoinMessage(channel: string, missing: readonly string[]): string {
  return `🔒 ${i18n.__mf("play.cantJoinMissing", { channel, permissions: permissionNames(missing) })}`;
}

/**
 * How a server fixes a `cantJoin`, as a Discord subtext line: most servers
 * that met it (12-13, 12-14) were new and got their first song only after
 * finding the fix themselves. For answers in Discord only.
 */
export function cantJoinHint(): string {
  return `-# 💡 ${i18n.__("play.cantJoinHint")}`;
}

/** Localized message for a refusal from `enqueue` or `playGate`. */
export function playRejectionMessage(rejection: PlayRejection, query: string, channel: ChannelLabel = mentionChannel): string {
  const { code, detail } = rejection;
  switch (code) {
    case "notInVoice":
      return `🔇 ${i18n.__("play.errorNotChannel")}`;
    case "emptyQuery":
      return i18n.__mf("play.usageReply", { prefix: "/" });
    case "initializing":
      return `⏳ ${i18n.__("play.initializing")}`;
    case "botBusy":
      return `🎧 ${i18n.__mf("play.botNotInChannel", { channel: channel(detail.channelId, detail.channelName) })}`;
    case "cantJoin":
      return cantJoinMessage(channel(detail.channelId, detail.channelName), detail.missing.split(","));
    case "channelNotAllowed":
      return `🚫 ${i18n.__("play.notAllowedChannel")}`;
    case "noResults":
      return detail.message || playErrorMessage(new PlayError("noResults"), query);
    case "blacklisted":
      return `❌ ${i18n.__("router.blacklisted")}`;
    case "commandDisabled":
      return `🚫 ${i18n.__mf("router.commandDisabled", { name: detail.name || "play" })}`;
    case "gameRunning":
      return `🎯 ${i18n.__mf("guess.blockedDuringGame", { stop: mention("guess", "stop") })}`;
    case "noPermission":
      return detail.message || `🔒 ${i18n.__("permissions.deny.hint")}`;
  }
}

/**
 * Refusals about the requester or the voice channel rather than the song:
 * when queueing several songs, the rest would fail the same way.
 */
export function isRequesterRejection(error: unknown): error is PlayRejection {
  return error instanceof PlayRejection && error.code !== "noResults" && error.code !== "emptyQuery";
}

/**
 * The server rules Bot.ts applies to slash commands (blacklist, command
 * turned off for non-managers), for play requests that arrive another way:
 * the dashboard and persistent buttons. Returns the refusal, or null.
 */
export async function playGate(guildId: string, member: GuildMember, commandName = "play"): Promise<PlayRejection | null> {
  const settings = await GuildSettingsService.getInstance().getSettings(guildId);
  if (settings.blacklistedUsers?.includes(member.id)) return new PlayRejection("blacklisted");
  const isManager = member.permissions.has(PermissionFlagsBits.ManageGuild);
  if (!isManager && settings.disabledCommands?.includes(commandName)) {
    return new PlayRejection("commandDisabled", { name: commandName });
  }
  return null;
}

/**
 * Replies that still show the "join a voice channel" notice of
 * `awaitVoiceJoin`: until an answer here, or the fleet's, takes its place.
 */
const joinNotices = new WeakSet<object>();

/**
 * Replies that are Components V2 messages. Discord takes no `content` on
 * those (and a message never goes back to plain text), so a text answer
 * there goes in a container.
 */
const cardReplies = new WeakSet<object>();

/** For a caller that made the reply a Components V2 message itself (a search pick's `update`). */
export function markCardReply(interaction: object): void {
  cardReplies.add(interaction);
}

/** Answer a play request: the reply, or a change to the reply already there. Never throws. */
export async function answer(interaction: RepliableInteraction, payload: Record<string, unknown>, ephemeral = false) {
  const flags = ((payload.flags as number) ?? 0) | (ephemeral ? MessageFlags.Ephemeral : 0);
  // An answer repeats what the member typed (a query, a file's name): it never pings anyone.
  const body: Record<string, unknown> = { allowedMentions: { parse: [] }, ...payload };
  if (interaction.deferred || interaction.replied) {
    // Ephemerality is fixed when deferring; the Components V2 flag may be added on edit.
    let editFlags = flags & ~MessageFlags.Ephemeral;
    let edit: Record<string, unknown> = body;
    if (cardReplies.has(interaction) && !(editFlags & V2) && typeof body.content === "string") {
      const { content, ...rest } = body;
      edit = { ...rest, components: [new ContainerBuilder().addTextDisplayComponents((t) => t.setContent(content))] };
      editFlags |= V2;
    }
    // The notice is text. An answer with none of its own (an embed, a container) takes it
    // away: Discord turns a reply into a Components V2 one only when its text is removed.
    const overNotice = joinNotices.delete(interaction) ? { content: null } : {};
    return interaction
      .editReply({ ...overNotice, ...edit, flags: editFlags || undefined } as any)
      .then((message) => (editFlags & V2 && cardReplies.add(interaction), message))
      .catch(console.error);
  }
  return interaction
    .reply({ ...body, flags } as any)
    .then((response) => (flags & V2 && cardReplies.add(interaction), response))
    .catch(console.error);
}

/** Nothing has been said to the member yet (but "thinking…", by utils/ackGuard), or only a notice another may replace. */
function takesNotice(interaction: RepliableInteraction): boolean {
  if (joinNotices.has(interaction)) return true;
  return !interaction.replied && (!interaction.deferred || wasAutoAcked(interaction));
}

/**
 * Gives a member who asked for music from outside voice the time to join a
 * channel: they are told so in private, and the request goes on by itself
 * once they are in one. False when they did not within JOIN_WAIT_MS
 * (`notInVoice`) or asked again meanwhile (`askedAgain`: only their newest
 * request waits): they have been told, and the refusal is noted. False
 * too when the notice could not be sent (the interaction is gone) and the
 * member is not in voice: nothing would be heard, and a caller that spends
 * something first (an AI use) must not.
 *
 * Only a request nothing has answered yet waits, so that the notice is its
 * first answer. Any other (a search pick, a command that answered before
 * asking for the song) goes straight on and is refused as before.
 * `giveUp` replaces the usual refusal when the member does not join.
 */
export async function awaitVoiceJoin(interaction: RepliableInteraction<"cached">, giveUp?: string): Promise<boolean> {
  replaceVoiceWait(interaction.guildId, interaction.user.id, interaction.createdTimestamp);
  const inVoice = () => Boolean((interaction.member as GuildMember | null)?.voice?.channel);
  if (inVoice() || !takesNotice(interaction)) return true;

  const askedAt = Date.now();
  // The wait starts before the notice goes out: a join while it is on its way counts, and
  // an older request of the member stops waiting now (the command typed again plays once).
  const waited = waitForVoiceJoin(interaction.guildId, interaction.user.id, JOIN_WAIT_MS, undefined, interaction.createdTimestamp);
  await answer(interaction, { content: `🔊 ${i18n.__mf("play.joinToPlay", { minutes: JOIN_WAIT_MS / 60_000 })}` }, true);
  // The notice did not get through: there is nobody to wait for, nor to tell.
  if (!interaction.replied) {
    if (inVoice()) return true;
    noteRefusal(interaction, "notInVoice");
    return false;
  }
  joinNotices.add(interaction);

  const outcome = await waited;
  noteWait(interaction, Date.now() - askedAt);
  // Members found in voice when the bot reconnects come without an event: look once more.
  if (outcome === "joined" || (outcome === "timedOut" && inVoice())) return true;

  noteRefusal(interaction, outcome === "replaced" ? "askedAgain" : "notInVoice");
  await answer(interaction, { content: giveUp ?? playRejectionMessage(new PlayRejection("notInVoice"), "") }, true);
  return false;
}

/** How many channels to go to the notice of `awaitOpenChannel` names. */
const MAX_OPEN_CHANNELS = 3;

/** Voice channels the bot can play in and the member can walk into, in the server's order. */
async function openChannelsFor(guild: Guild, member: GuildMember, except: string): Promise<VoiceBasedChannel[]> {
  const me = guild.members.me;
  const candidates = [...guild.channels.cache.values()]
    .filter((channel): channel is VoiceChannel => channel.type === ChannelType.GuildVoice)
    .filter((channel) => {
      if (channel.id === except || channel.id === guild.afkChannelId) return false;
      if (missingVoicePermissions(me ? channel.permissionsFor(me) : null).length) return false;
      if (!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) return false;
      return !channel.userLimit || channel.members.size < channel.userLimit;
    })
    .sort((a, b) => a.rawPosition - b.rawPosition);

  const open: VoiceBasedChannel[] = [];
  for (const channel of candidates) {
    if (open.length === MAX_OPEN_CHANNELS) break;
    const allowed = await assertChannelAllowed(guild.id, channel.id).then(() => true, () => false);
    if (allowed) open.push(channel);
  }
  return open;
}

/** The private notice of `awaitOpenChannel`: what is missing, and the ways on that need no second command. */
async function closedChannelNotice(guild: Guild, member: GuildMember, closed: PlayRejection, waitMs: number): Promise<string> {
  const open = await openChannelsFor(guild, member, closed.detail.channelId).catch(() => []);
  const lines = [playRejectionMessage(closed, "")];
  if (open.length) lines.push(`▶️ ${i18n.__mf("play.cantJoinMove", { channels: open.map((c) => `<#${c.id}>`).join(" · ") })}`);
  lines.push(
    `🔧 ${i18n.__mf("play.cantJoinAllow", {
      bot: `<@${guild.members.me?.id}>`,
      permissions: permissionNames(closed.detail.missing.split(","))
    })}`,
    `-# ⏳ ${i18n.__mf("play.cantJoinWait", { minutes: Math.floor(waitMs / 60_000) })}`
  );
  return lines.join("\n");
}

/**
 * Gives a member whose voice channel the bot may not enter (a private one,
 * nearly always: the bot lacks View Channel) the time to move to another or
 * to let the bot in: the request goes on by itself once either happens.
 * Before, it was a refusal and the command had to be typed again; of 6
 * servers that met it with /play in a week (2026-12-19..26), 2 had played
 * nothing since, one of them a server back for its second session.
 *
 * "noWait" when there is nothing to wait for (another refusal, which
 * `enqueue` words, or an answer already given that no notice may replace),
 * "opened" when the wait paid off, "refused" when it did not: the member
 * has been told, and the refusal is noted.
 */
async function awaitOpenChannel(interaction: RepliableInteraction<"cached">, query: string): Promise<"noWait" | "opened" | "refused"> {
  const member = interaction.member as GuildMember;
  if (!takesNotice(interaction)) return "noWait";
  const { guild } = interaction;
  const closed = await startRefusal({ guild, member, voiceChannel: member.voice?.channel ?? null, query });
  if (closed?.code !== "cantJoin") return "noWait";

  const me = guild.members.me;
  // Discord moves an idle member to the AFK channel by itself: nobody listens there.
  const canEnter = () => {
    const channel = member.voice?.channel;
    return Boolean(channel) && channel!.id !== guild.afkChannelId && !missingVoicePermissions(me ? channel!.permissionsFor(me) : null).length;
  };
  const askedAt = Date.now();
  // The wait for the member to join voice, if there was one, took part of the time Discord gives.
  const waitMs = Math.min(JOIN_WAIT_MS, interaction.createdTimestamp + LAST_WAIT_ENDS_MS - askedAt);
  const waited = waitForVoiceJoin(interaction.guildId, interaction.user.id, waitMs, canEnter, interaction.createdTimestamp);
  await answer(interaction, { content: await closedChannelNotice(guild, member, closed, waitMs) }, true);
  if (interaction.replied) joinNotices.add(interaction);
  // The notice did not get through: nobody knows there is something to wait for.
  const outcome = interaction.replied ? await waited : "timedOut";
  noteWait(interaction, Date.now() - askedAt, "channel");
  if (outcome === "joined" || (outcome === "timedOut" && canEnter())) return "opened";

  noteRefusal(interaction, outcome === "replaced" ? "askedAgain" : "cantJoin", closed.detail.missing);
  await answer(interaction, { content: `${playRejectionMessage(closed, "")}\n${cantJoinHint()}` }, true);
  return "refused";
}

/**
 * `dispatchPlay` for a request that may have waited for its member: an
 * answer from the fleet (handed over, or no bot free) takes the notice's
 * place instead of following it.
 */
export async function dispatchAfterWait(request: DispatchRequest): Promise<boolean> {
  const { interaction } = request;
  replaceVoiceWait(interaction.guildId, interaction.user.id, interaction.createdTimestamp);
  const answeredThere = await dispatchPlay({ ...request, overNotice: joinNotices.has(interaction) });
  if (answeredThere) joinNotices.delete(interaction);
  return answeredThere;
}

/**
 * Whether this instance goes on with a play request. The member is given
 * the time to join a voice channel (`awaitVoiceJoin`), and one this bot may
 * enter (`awaitOpenChannel`); with a fleet, another Bypass instance may
 * serve that channel, and then the request is handed over (or refused) and
 * answered there. A `local` request was routed by its
 * caller.
 */
export async function playsHere(request: PlayRequest): Promise<boolean> {
  if (request.local) return true;
  const { interaction } = request;
  if (!(await awaitVoiceJoin(interaction))) return false;
  if (await dispatchAfterWait(request)) return false;
  const wait = await awaitOpenChannel(interaction, request.query);
  if (wait !== "opened") return wait === "noWait";
  // Minutes may have passed: another instance may serve the channel they are in now, or this one play elsewhere.
  return !(await dispatchAfterWait(request));
}

/** The confirmation shown after a successful /play. */
export function buildPlayReply(result: EnqueueResult, query: string): ContainerBuilder {
  const { track, playlist, added, position, qualityBadge } = result;
  // A Founder's song that went ahead of the plain ones says so.
  const priority = position > 0 && isPriorityTrack(track) ? ` · ⚡ ${i18n.__("priorityQueue.badge")}` : "";
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a);
  const link = (title: string, url: string) => (isHttpUrl(url) ? `[${linkLabel(title, 80)}](${url})` : safeText(title, 80));
  // A station or a live stream has no length; an episode whose feed gives none shows nothing.
  const length = track.durationMS ? `\`${formatDuration(track.durationMS)}\`` : isLiveTrack(track) ? `🔴 ${i18n.__("player.live")}` : "";
  const line = (...parts: string[]) => parts.filter(Boolean).join(" · ");

  let header: string;
  let body: string;
  if (playlist && added > 1) {
    header = `📋 ${i18n.__("play.playlistTitle")}`;
    body = `**${link(playlist.title || "Playlist", playlist.url || query)}** · ${i18n.__mf("play.playlistTracks", { count: added })}${priority}`;
  } else if (position === 0) {
    header = `▶️ ${i18n.__("play.nowPlayingTitle")}`;
    body = line(`**${link(track.title, track.url)}**`, safeText(track.author, 50), length);
  } else {
    header = `➕ ${i18n.__("play.addedTitle")}`;
    const where = position === 1 && result.queue.tracks.at(0)?.id === track.id ? i18n.__("play.positionNext") : i18n.__mf("play.position", { position });
    body = line(`**${link(track.title, track.url)}**`, safeText(track.author, 50), length, where) + priority;
  }

  const full = queueFullNote(result, result.queueCap);
  const text = `-# ${header}\n${body}` + (full ? `\n-# 📜 ${full}` : "") + (qualityBadge ? `\n-# ${qualityBadge}` : "");
  const thumb = playlist?.thumbnail || track.thumbnail;
  // A single song that starts now gets its cover in the player panel; an album or playlist shows its own here.
  if (isHttpUrl(thumb) && (position !== 0 || (playlist && added > 1))) {
    container.addSectionComponents((s) => s.addTextDisplayComponents((t) => t.setContent(text)).setThumbnailAccessory((th) => th.setURL(thumb)));
  } else {
    container.addTextDisplayComponents((t) => t.setContent(text));
  }
  return container;
}

/**
 * The channel where this bot plays for people, when it is not `voiceChannelId`.
 * Moving the bot from there would hijack their music.
 */
export function listenersElsewhere(guild: Guild, voiceChannelId: string): VoiceBasedChannel | null {
  const queue = DiscordPlayerService.getInstance().getQueue(guild.id);
  const botChannel = guild.members.me?.voice.channel ?? null;
  if (!botChannel || botChannel.id === voiceChannelId || !queue || queue.deleted || !queue.currentTrack) return null;
  return botChannel.members.some((m) => !m.user.bot) ? botChannel : null;
}

export interface EnqueueRequest {
  guild: Guild;
  /** Who asked: their quality setting and premium perks apply, and they show as the requester. */
  member: GuildMember;
  /** Where to play; null is refused with `notInVoice`. */
  voiceChannel: VoiceBasedChannel | null;
  /** Where the player panel goes if this starts a new session (null: no panel). */
  textChannel: TextChannel | null;
  query: string;
  next?: boolean;
  searchEngine?: SearchQueryType;
  /**
   * What to play for what was typed, when that takes a lookup (/play_spotify
   * finds the song on Spotify first). Called once the request is accepted
   * and the server's limits allow a song; a lookup that finds nothing
   * throws `PlayRejection("noResults")`, with its own message if it has one.
   */
  resolve?: (query: string) => Promise<string>;
  /** The song is already known (listen along): see PlayOptions.song. `query` names it in messages. */
  song?: import("../services/linkBridge").BridgedSong;
}

export interface EnqueueHooks {
  /**
   * Called once the instant checks pass (voice channel, query, player ready,
   * bot not busy elsewhere, voice permissions) and before anything slow.
   * The slash flow defers its reply here.
   */
  onAccepted?: () => unknown;
}

export interface EnqueueResult extends PlayResult {
  /** Quality line for the confirmation; null at standard quality. */
  qualityBadge: string | null;
  /** The queue limit that applied to this add (`queueRoomFor`). */
  queueCap: number;
  /** How these songs were placed in the line; songs that follow them (a collection's rest) take the same. */
  placement: QueuePlacement;
}

/**
 * The play pipeline without an interaction: voice and permission checks,
 * server limits, the requester's quality and premium perks, then the player.
 * Throws a `PlayRejection` for refusals and a `PlayError` (or any other
 * error) from the player; `playRejectionMessage` / `playErrorMessage` turn
 * them into text.
 */
export async function enqueue(request: EnqueueRequest, hooks: EnqueueHooks = {}): Promise<EnqueueResult> {
  const { guild, member, voiceChannel, next, searchEngine } = request;
  const query = request.query.trim();
  const playerService = DiscordPlayerService.getInstance();

  if (!voiceChannel) throw new PlayRejection("notInVoice");
  await assertCanStart({ guild, member, voiceChannel, query });
  const existing = playerService.getQueue(guild.id);

  await hooks.onAccepted?.();

  await assertChannelAllowed(guild.id, voiceChannel.id);

  const live = existing && !existing.deleted ? existing : null;
  const perks = await premiumFeaturesOf(member.id, PLAY_PERKS).catch(() => new Set<PremiumFeature>());
  const limit = await queueRoomFor(member.id, guild.id, live, perks.has("bigger_queue"));

  const playable = request.resolve ? await request.resolve(query) : query;

  // Idle bot in another (empty) channel: follow the requester.
  let moved = false;
  if (live?.channel && live.channel.id !== voiceChannel.id) {
    try {
      await playerService.moveTo(live, voiceChannel);
      moved = true;
    } catch {
      try {
        live.delete();
      } catch {
        /* already gone */
      }
    }
  }

  const { quality } = await getPlaybackSettings(member.id, guild.id);
  const longer = perks.has("longer_songs");
  const priority = perks.has("priority_queue");
  const playlistLimit = Math.max(1, limit.cap - (live?.tracks.size ?? 0));

  // play() only uses the text channel as a new queue's panel channel.
  const result = await playerService.play(voiceChannel, playable, request.textChannel as TextChannel, quality.bitrate, playlistLimit, {
    requestedBy: member.user,
    next,
    searchEngine,
    ignoreDurationLimit: longer,
    priority,
    song: request.song,
    moved
  });
  if (!result) throw new PlayRejection("noResults");
  if (!next && (await takeOverFromAutoplay(member, result))) result.position = 0;

  // The badge names what the encoder will send in this channel, not the tier's ceiling.
  const sendKbps = targetKbps(Math.max(quality.bitrate, (result.queue?.metadata as QueueMetadata | undefined)?.audioBitrate ?? 0), voiceChannel.bitrate);
  return {
    ...result,
    qualityBadge: quality.bitrate > 128 ? getQualityBadge(sendKbps) : null,
    queueCap: limit.cap,
    placement: { priority, playNext: Boolean(next) }
  };
}

/**
 * Autoplay is playing a song nobody asked for, and now somebody asked for
 * one: theirs starts at once instead of waiting for it to end. (Of 239 songs
 * asked for over an autoplay song, 125 had it skipped within 30 seconds;
 * 2026-12-27.) Only for a member who may skip, and only when nobody else's
 * song is waiting. A station or AI radio keeps its song, since a member
 * started it. Whether the song was cut off.
 */
async function takeOverFromAutoplay(member: GuildMember, { queue, track, position, added }: PlayResult): Promise<boolean> {
  const playing = queue.currentTrack;
  const canTakeOver = () =>
    !queue.deleted &&
    queue.currentTrack === playing &&
    isAutoplayPick(playing) &&
    autoplayMakesWay(queue) &&
    !(queue.metadata as QueueMetadata | undefined)?.radio &&
    queue.tracks.at(0)?.id === track.id &&
    queue.tracks.filter((waiting) => !isAutoplayTrack(waiting)).length <= added;
  if (position !== 1 || !canTakeOver()) return false;
  // The rule is read from the settings: the song may have ended by itself meanwhile.
  if (!(await canUse(member, "skip")).ok || !canTakeOver()) return false;
  cutOffSong(queue);
  return true;
}

/**
 * The checks that need no lookup of the song: whether this bot may play
 * `query` for the member in `voiceChannel` now. Throws a PlayRejection.
 */
async function assertCanStart({ guild, member, voiceChannel, query }: Pick<EnqueueRequest, "guild" | "member" | "query"> & { voiceChannel: VoiceBasedChannel }): Promise<void> {
  const playerService = DiscordPlayerService.getInstance();
  if (!query) throw new PlayRejection("emptyQuery");
  if (!playerService.isInitialized()) throw new PlayRejection("initializing");
  // Buttons, history, collections, search picks and the dashboard all land
  // here; queueing music would end (or break) a guess-the-song round.
  if (isGuessGameQueue(playerService.getQueue(guild.id))) throw new PlayRejection("gameRunning");
  // Every way of adding songs (slash, context menu, search, history,
  // collections, dashboard) answers to the server's "play" rule.
  await assertMayPlay(member);

  // Already playing for people in another channel: don't hijack it.
  const existing = playerService.getQueue(guild.id);
  const botChannel = guild.members.me?.voice.channel;
  if (botChannel && botChannel.id !== voiceChannel.id && existing && !existing.deleted && existing.currentTrack) {
    if (listenersIn(botChannel) > 0) throw new PlayRejection("botBusy", { channelId: botChannel.id, channelName: botChannel.name });
  }

  const me = guild.members.me;
  const missing = missingVoicePermissions(me ? voiceChannel.permissionsFor(me) : null);
  if (missing.length) {
    throw new PlayRejection("cantJoin", { channelId: voiceChannel.id, channelName: voiceChannel.name, missing: missing.join(",") });
  }
}

/** What `assertCanStart` would refuse the member with, or null when the request can start. */
async function startRefusal(request: Pick<EnqueueRequest, "guild" | "member" | "voiceChannel" | "query">): Promise<PlayRejection | null> {
  const { voiceChannel, query } = request;
  if (!voiceChannel) return new PlayRejection("notInVoice");
  try {
    await assertCanStart({ ...request, voiceChannel, query: query.trim() });
    return null;
  } catch (error) {
    if (error instanceof PlayRejection) return error;
    throw error;
  }
}

/** The server's "play" rule: every way of adding songs answers to it. Throws a PlayRejection. */
async function assertMayPlay(member: GuildMember): Promise<void> {
  const verdict = await canUse(member, "play");
  if (!verdict.ok) throw new PlayRejection("noPermission", { message: denialMessage(verdict) });
}

/** The server's music channels, and this instance's channel scope from the permission rules ([] = any). Throws a PlayRejection. */
async function assertChannelAllowed(guildId: string, voiceChannelId: string): Promise<void> {
  if (!(await GuildSettingsService.getInstance().isVoiceChannelAllowed(guildId, voiceChannelId))) {
    throw new PlayRejection("channelNotAllowed");
  }
  const instance = Number(process.env.BOT_INSTANCE) || 1;
  if (!isChannelAllowedForInstance(await permissionConfigFor(guildId), instance, voiceChannelId)) {
    throw new PlayRejection("channelNotAllowed");
  }
}

/**
 * A song for `queue` that is not queued yet (a /party vote nomination: it
 * joins the queue only if it wins), by the rules a /play in the queue's
 * channel answers to: the "play" rule, the server's channels and this
 * instance's scope, the queue size, the song length (with the member's
 * longer-songs perk) and duplicates. Throws a PlayRejection or a PlayError
 * (`playRejectionMessage` / `playErrorMessage` word them).
 */
export async function findSongFor(member: GuildMember, queue: GuildQueue, query: string): Promise<Track> {
  await assertMayPlay(member);
  const channelId = queue.channel?.id;
  if (!channelId) throw new PlayRejection("notInVoice");
  await assertChannelAllowed(queue.guild.id, channelId);
  const perks = await premiumFeaturesOf(member.id, ["bigger_queue", "longer_songs"]).catch(() => new Set<PremiumFeature>());
  await queueRoomFor(member.id, queue.guild.id, queue, perks.has("bigger_queue"));
  const longer = perks.has("longer_songs");
  return DiscordPlayerService.getInstance().findSong(queue, query, { requestedBy: member.user, ignoreDurationLimit: longer });
}

export interface EnqueueReplies {
  /** Answer privately. Refusals before the request is accepted always are. */
  ephemeral?: boolean;
  /** What to call the request in a refusal ("no results for …"): a file's name rather than its address. The query when left out. */
  label?: string;
  /** How to word a failure the player gave no code for; `playErrorMessage` when left out. */
  failureMessage?: (error: unknown) => string;
  /** What to try when nothing was found (a Discord subtext line), in place of `noResultsHint`. */
  hint?: string;
}

/**
 * `enqueue` for a member's interaction, for every command that adds songs:
 * the reply is deferred once the request is accepted, and a refusal or a
 * player error is answered here (and noted for the command's telemetry).
 * Returns what was queued, for the caller to confirm, or null when the
 * member has been told why nothing was.
 */
export async function enqueueFor(
  interaction: RepliableInteraction<"cached">,
  request: Pick<EnqueueRequest, "query" | "next" | "searchEngine" | "resolve">,
  replies: EnqueueReplies = {}
): Promise<EnqueueResult | null> {
  const ephemeral = Boolean(replies.ephemeral);
  const query = request.query.trim();
  const named = replies.label ?? query;
  const guild = interaction.guild;
  const member = interaction.member as GuildMember;
  let accepted = false;

  try {
    return await enqueue(
      {
        ...request,
        guild,
        member,
        voiceChannel: member?.voice?.channel ?? null,
        textChannel: (interaction.channel ?? guild.systemChannel) as TextChannel | null,
        query
      },
      {
        onAccepted: async () => {
          accepted = true;
          if (!interaction.deferred && !interaction.replied) {
            await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {}).catch((error) => {
              if (isExpiredInteraction(error)) throw error;
              console.error(error);
            });
          }
        }
      }
    );
  } catch (error) {
    // Discord told the member the command failed, and nothing sent here reaches them: they type
    // it again. Playing this one as well would queue the song (or the playlist) twice.
    if (isExpiredInteraction(error)) {
      noteRefusal(interaction, "late");
      return null;
    }
    const code = error instanceof PlayRejection || error instanceof PlayError ? error.code : "error";
    // `named` = what the member typed (a file's name, never its signed address);
    // for `cantJoin`, which permissions the bot lacked.
    const noted = code === "noResults" ? named : error instanceof PlayRejection && code === "cantJoin" ? error.detail.missing : undefined;
    noteRefusal(interaction, code, noted);
    // Instant refusals are always private and come before the reply is deferred.
    if (!accepted) {
      if (error instanceof PlayRejection) {
        const fix = code === "cantJoin" ? `\n${cantJoinHint()}` : "";
        await answer(interaction, { content: playRejectionMessage(error, named) + fix }, true);
        return null;
      }
      throw error;
    }
    // A search that found nothing says what to try next: the command's own advice, else the
    // search advice unless the command named the request itself (a file) or the lookup
    // already gave its own words for it (a message, or why a link gave nothing).
    const explained = (error instanceof PlayRejection && error.detail.message) || (error instanceof PlayError && error.detail.reason);
    const hint =
      code === "noResults" && !explained && (replies.hint || replies.label === undefined)
        ? `\n${replies.hint ?? noResultsHint(query)}`
        : "";
    if (error instanceof PlayRejection) {
      await answer(interaction, { content: playRejectionMessage(error, named) + hint }, ephemeral);
      return null;
    }
    const coded = error instanceof PlayError;
    if (!coded) console.error("[play] ❌ Error:", error);
    const text = coded || !replies.failureMessage ? playErrorMessage(error, named) : replies.failureMessage(error);
    await answer(interaction, { content: text + hint, components: [] }, ephemeral);
    return null;
  }
}

/**
 * The one play pipeline behind /play, /playnext, search picks and the
 * "Play in voice channel" context menu: `enqueueFor` plus the confirmation.
 * The player panel (services/playerPanel.ts) shows the controls.
 */
export async function runPlay(request: PlayRequest): Promise<EnqueueResult | null> {
  const { interaction, next, searchEngine } = request;
  const ephemeral = Boolean(request.ephemeral);
  const query = request.query.trim();

  if (!(await playsHere(request))) return null;
  if (request.confirm && !(await request.confirm())) {
    // The reason came as a message of its own: the notice must not go on promising the song.
    if (joinNotices.delete(interaction)) await interaction.deleteReply().catch(console.error);
    return null;
  }

  const result = await enqueueFor(interaction, { query, next, searchEngine }, { ephemeral, label: request.label, hint: request.hint });
  if (!result) return null;
  await answer(
    interaction,
    { components: [buildPlayReply(result, query)], flags: V2, allowedMentions: { parse: [] } },
    ephemeral
  );
  return result;
}
