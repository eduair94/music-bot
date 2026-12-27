import { QueryType, SearchQueryType, Track } from "discord-player";
import {
  ContainerBuilder,
  GuildMember,
  MessageFlags,
  RepliableInteraction,
  User
} from "discord.js";
import type { ICollection } from "../models/Collection";
import type { BusCollectionTrack } from "../shared/types";
import { formatDuration, safeText } from "../utils/format";
import { i18n } from "../utils/i18n";
import {
  cantJoinHint,
  cantJoinMessage,
  dispatchAfterWait,
  EnqueueResult,
  missingVoicePermissions,
  playErrorMessage,
  PlayRejection,
  playRejectionMessage,
  queueFullNote,
  queueRoomFor,
  runPlay,
  unknownLengthMessage
} from "../utils/playFlow";
import { hasPremiumFeature } from "../utils/premiumCheck";
import { addAsked, markPlacement, planFollowing } from "../utils/queueOrder";
import { DiscordPlayerService, hasSongOn, isGuessGameQueue, PlayError } from "./discordPlayer";
import { GuildSettingsService } from "./guildSettings";
import { musicServiceOf } from "./musicServices";
import { siteOfHost } from "./sites/sites";
import { fitsLengthLimit, hasOwnExtractor, lengthRefusal, sourceQueryTypeOf, unknownLengthKind } from "./sourceQueries";
import { noteRefusal } from "./telemetry/events";

/**
 * Loading a collection into the queue (/collections load and the Play / Add
 * to queue buttons on a collection).
 *
 * The first song goes through runPlay, the same pipeline as /play: voice and
 * permission checks, allowed channels, queue size, the presser as requester,
 * their audio quality. The rest join that queue as tracks that stream through
 * the player's yt-dlp hook when their turn comes (the way the player queues
 * YouTube playlists and Apple Music / Deezer albums), so a 300-song
 * collection doesn't need 300 searches up front.
 */
export type LoadMode = "next" | "end";

const ACCENT = 0xf8aa2a;

function isSearchUrl(url: string): boolean {
  return /^ytsearch\d*:/i.test(url);
}

/** YouTube and SoundCloud links: their extractors stream them as they are. */
function isDirectlyStreamable(url: string): boolean {
  const service = musicServiceOf(url);
  return service === "youtube" || service === "soundcloud";
}

function searchText(track: BusCollectionTrack): string {
  const artist = track.author && track.author !== "Unknown" && track.author !== "Unknown Artist" ? track.author : "";
  return artist ? `${artist} - ${track.title}` : track.title;
}

/**
 * What streams for a stored track: YouTube and SoundCloud links, "ytsearch1:"
 * queries, and what one of Bypass's own extractors plays (stations, podcast
 * episodes, yt-dlp sites' pages, direct links) as they are; anything else
 * (Spotify links, pages of a site that are no recording) as a YouTube
 * search for "Artist - Title".
 */
export function streamUrlFor(track: BusCollectionTrack): string {
  const url = (track.url || "").trim();
  if (isSearchUrl(url) || isDirectlyStreamable(url) || hasOwnExtractor(url)) return url;
  return `ytsearch1:${searchText(track)} audio`;
}

/** The query handed to /play's pipeline for a stored track. */
export function playQueryFor(track: BusCollectionTrack): string {
  const url = streamUrlFor(track);
  if (!isSearchUrl(url)) return url;
  return url.replace(/^ytsearch\d*:/i, "").replace(/\s+audio$/i, "").trim() || track.title;
}

/** A queue track for a stored one, resolved by yt-dlp when it plays. */
export function toQueueTrack(track: BusCollectionTrack, requestedBy: User): Track | null {
  const playerService = DiscordPlayerService.getInstance();
  const player = playerService.getPlayer();
  const extractor = playerService.getYouTubeExtractor();
  if (!player || !extractor) return null;

  const url = streamUrlFor(track);
  // A station, episode, site recording or direct link streams from its own extractor
  // (picked by the query type), which looks its address up again.
  const sourceType = sourceQueryTypeOf(url);
  const queued = new Track(player, {
    title: track.title,
    description: "",
    author: track.author || "Unknown",
    url,
    thumbnail: track.thumbnail ?? "",
    duration: formatDuration((track.duration || 0) * 1000),
    views: 0,
    requestedBy,
    source: (siteOfHost(url) as Track["source"] | null) ?? (sourceType ? "arbitrary" : musicServiceOf(url) === "soundcloud" ? "soundcloud" : "youtube"),
    queryType: (sourceType as SearchQueryType | null) ?? (isSearchUrl(url) ? QueryType.YOUTUBE_SEARCH : QueryType.YOUTUBE_VIDEO),
    raw: { title: track.title, author: track.author, url: track.url }
  });
  queued.extractor = sourceType ? null : extractor;
  return queued;
}

/**
 * Queue the songs after a collection's first one (`first`, already queued by
 * the play pipeline): right behind it while it waits in the queue (queued
 * next, or ahead as a Founder's priority song), else at the end, with the
 * same place in the line; a Founder's priority stops at 10 songs waiting
 * (utils/queueOrder planFollowing) and the rest go in behind the songs people asked for. At most the
 * room left under the member's queue limit. Used by the primary and by a fleet instance the collection was
 * handed to.
 */
export function queueCollectionRest(
  first: Pick<EnqueueResult, "queue" | "track" | "placement" | "queueCap">,
  tracks: BusCollectionTrack[],
  requestedBy: User
): { queued: number; leftOut: number } {
  const { queue } = first;
  const room = Math.max(0, first.queueCap - queue.tracks.size);
  const rest = tracks
    .slice(0, room)
    .map((t) => toQueueTrack(t, requestedBy))
    .filter((t): t is Track => t !== null);
  const leftOut = Math.max(0, tracks.length - room);
  if (rest.length === 0) return { queued: 0, leftOut };
  const waiting = queue.tracks.toArray();
  const { index, marked, placement } = planFollowing(waiting, rest.length, first.placement, requestedBy.id);
  const ahead = rest.slice(0, marked);
  const behind = rest.slice(marked);
  markPlacement(ahead, placement);
  const at = waiting.indexOf(first.track);
  const from = at >= 0 ? at + 1 : index ?? waiting.length;
  ahead.forEach((track, i) => queue.insertTrack(track, from + i));
  addAsked(queue, behind);
  return { queued: rest.length, leftOut };
}

/** The confirmation's line for a collection that did not all fit, or null. */
export function collectionFullNote(added: number, leftOut: number, queueCap: number): string | null {
  return leftOut > 0 ? queueFullNote({ added, overflow: { total: added + leftOut } }, queueCap) : null;
}

/** Songs to try before giving up on a collection whose first songs won't play. */
export const COLLECTION_FIRST_ATTEMPTS = 3;

async function respond(interaction: RepliableInteraction, content: string): Promise<void> {
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply({ content, components: [] });
    else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  } catch (error) {
    console.error("[collections] Could not reply:", (error as Error)?.message ?? error);
  }
}

/**
 * Why /play would refuse right now (same checks, codes and messages as
 * runPlay), or null. Checked before the first attempt and after a failed one, so a
 * song that won't play is retried with the next one, but a voice or
 * permission problem is reported once.
 */
async function blockedReason(interaction: RepliableInteraction<"cached">): Promise<{ code: string; message: string } | null> {
  const guild = interaction.guild;
  const voiceChannel = (interaction.member as GuildMember | null)?.voice?.channel;
  const playerService = DiscordPlayerService.getInstance();
  const refused = (code: string, message: string) => ({ code, message });

  if (!voiceChannel) return refused("notInVoice", `🔇 ${i18n.__("play.errorNotChannel")}`);
  if (!playerService.isInitialized()) return refused("initializing", `⏳ ${i18n.__("play.initializing")}`);
  if (isGuessGameQueue(playerService.getQueue(guild.id))) {
    return refused("gameRunning", playRejectionMessage(new PlayRejection("gameRunning"), ""));
  }

  const existing = playerService.getQueue(guild.id);
  const live = existing && !existing.deleted ? existing : null;
  const botChannel = guild.members.me?.voice.channel;
  if (botChannel && botChannel.id !== voiceChannel.id && live?.currentTrack) {
    if (botChannel.members.filter((m) => !m.user.bot).size > 0) {
      return refused("botBusy", `🎧 ${i18n.__mf("play.botNotInChannel", { channel: `<#${botChannel.id}>` })}`);
    }
  }

  const me = guild.members.me;
  const missing = missingVoicePermissions(me ? voiceChannel.permissionsFor(me) : null);
  if (missing.length) return refused("cantJoin", `${cantJoinMessage(`<#${voiceChannel.id}>`, missing)}\n${cantJoinHint()}`);

  const settingsService = GuildSettingsService.getInstance();
  if (!(await settingsService.isVoiceChannelAllowed(guild.id, voiceChannel.id))) {
    return refused("channelNotAllowed", `🚫 ${i18n.__("play.notAllowedChannel")}`);
  }
  try {
    await queueRoomFor(interaction.user.id, guild.id, live);
  } catch (error) {
    if (error instanceof PlayError) return refused(error.code, playErrorMessage(error, ""));
    throw error;
  }
  return null;
}

/** What loading a collection put in this instance's queue. */
export interface LoadedCollection {
  /** Its songs, in order (the first may be playing already). */
  tracks: Track[];
  /** A song was on: the collection waits behind it. */
  behind: boolean;
}

/**
 * Queue a collection for the user behind `interaction`. `next` puts it right
 * after the current song (or starts it when nothing plays); `end` appends.
 * Null when nothing was queued here: refused (the member was told why), or
 * handed to another Bypass instance.
 */
export async function loadCollection(
  interaction: RepliableInteraction<"cached">,
  collection: ICollection,
  mode: LoadMode,
  ephemeral: boolean
): Promise<LoadedCollection | null> {
  const refuse = async (code: string, message: string) => {
    noteRefusal(interaction, code);
    await respond(interaction, message);
    return null;
  };
  if (collection.tracks.length === 0) return refuse("empty", `📭 ${i18n.__("collections.load.empty")}`);

  const guildId = interaction.guildId;
  const settings = await GuildSettingsService.getInstance().getSettings(guildId);
  const longer = await hasPremiumFeature(interaction.user.id, "longer_songs").catch(() => false);
  const maxSeconds = longer ? 0 : settings.maxSongDuration ?? 0;
  const timed = (t: ICollection["tracks"][number]) => ({ url: t.url, durationMS: (t.duration || 0) * 1000 });
  const playable = collection.tracks.filter((t) => fitsLengthLimit(timed(t), maxSeconds * 1000));
  if (playable.length === 0) {
    const code = lengthRefusal(collection.tracks.map(timed));
    const message =
      code === "unknownLength"
        ? unknownLengthMessage(maxSeconds * 1000, unknownLengthKind(collection.tracks.map(timed)))
        : `⏱️ ${i18n.__mf("play.tooLong", { max: formatDuration(maxSeconds * 1000) })}`;
    return refuse(code, message);
  }

  // Fleet: when another Bypass instance serves (or should serve) the member's
  // voice channel, the whole collection goes there in one hand-off, before the
  // checks below that only describe this instance.
  const handedOff = await dispatchAfterWait({
    interaction,
    query: playQueryFor(playable[0]),
    next: mode === "next",
    ephemeral,
    collection: { name: collection.name, tracks: playable.slice(1) }
  });
  if (handedOff) return null;

  const blocked = await blockedReason(interaction);
  if (blocked) return refuse(blocked.code, blocked.message);

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  }

  const playerService = DiscordPlayerService.getInstance();
  const before = playerService.getQueue(guildId);
  const wasActive = Boolean(before && !before.deleted && hasSongOn(before));

  // First song through /play's pipeline; skip ones that can't be found.
  let result: Awaited<ReturnType<typeof runPlay>> = null;
  let index = 0;
  for (; index < Math.min(playable.length, COLLECTION_FIRST_ATTEMPTS); index++) {
    // Already routed above: play here.
    result = await runPlay({ interaction, query: playQueryFor(playable[index]), next: mode === "next", ephemeral, local: true });
    if (result) break;
    // runPlay already told the user why; only a song-specific failure is worth another try.
    if (await blockedReason(interaction)) return null;
  }
  if (!result) return null;

  const waiting = new Set(result.queue.tracks.toArray());
  const { queued, leftOut } = queueCollectionRest(result, playable.slice(index + 1), interaction.user);
  const tracks = [result.track, ...result.queue.tracks.toArray().filter((track) => !waiting.has(track))];
  const added = 1 + queued;
  const skipped = collection.tracks.length - added - leftOut;
  const lines = [i18n.__mf("collections.load.success", { name: safeText(collection.name, 80), count: added })];
  if (mode === "next" && wasActive) lines.push(`-# ${i18n.__("collections.load.queuedNext")}`);
  const full = collectionFullNote(added, leftOut, result.queueCap);
  if (full) lines.push(`-# 📜 ${full}`);
  if (skipped > 0) lines.push(`-# ${i18n.__mf("collections.load.skipped", { count: skipped })}`);

  const container = new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  try {
    // runPlay's confirmation is a Components V2 message; replace it with the summary.
    await interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } as any);
  } catch {
    // The reply is still plain text (an earlier song failed and its error is showing).
    await interaction
      .editReply({ content: lines.join("\n"), components: [], allowedMentions: { parse: [] } })
      .catch((error) => console.error("[collections] Could not confirm load:", (error as Error)?.message ?? error));
  }
  return { tracks, behind: wasActive && result.position > 0 };
}
