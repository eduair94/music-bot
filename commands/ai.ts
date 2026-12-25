import { randomBytes } from "node:crypto";
import {
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  ContainerBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  SeparatorSpacingSize,
  SlashCommandBuilder
} from "discord.js";
import type { ICollection, ICollectionTrack } from "../models/Collection";
import { aiAccess, consumeQuota, genBucket, refundQuota } from "../services/ai/aiAccess";
import { ClaudeCallError, claudeCredits } from "../services/ai/claudeCredits";
import { aiListOf, bringAheadOfOwnLists, bringListForward, markAiList } from "../services/ai/listQueue";
import { AiPlaylist, generatePlaylist, MAX_AI_TRACKS, MAX_PROMPT_LENGTH, MIN_AI_TRACKS, songLine } from "../services/ai/playlistGenerator";
import { collectionService } from "../services/collection";
import { collectionLimitRefusal } from "../services/collectionLimits";
import { loadCollection } from "../services/collectionPlayback";
import { DatabaseService } from "../services/database";
import { DiscordPlayerService, hasSongOn, isGuessGameQueue } from "../services/discordPlayer";
import { PlayerPanelService } from "../services/playerPanel";
import { noteRefusal } from "../services/telemetry/events";
import { canManageServerPlaylists, serverOwnerKey } from "../services/serverPlaylists";
import { registerComponentHandler } from "../structs/componentRouter";
import { aiFailureMessage, aiQuotaMessage, aiTrialNote, publicReply } from "../utils/aiReplies";
import { cutOffSong } from "../utils/cutOff";
import { safeText, truncate } from "../utils/format";
import { currentLocale, descriptionLocalizations, i18n } from "../utils/i18n";
import { gate } from "../utils/permissions";
import { awaitVoiceJoin } from "../utils/playFlow";
import { pressAsCommand } from "../utils/pressAsCommand";
import { startAiRadio } from "./radio";

/**
 * /ai — the AI DJ (Claude, on the owner's plan credits).
 *
 *   /ai playlist <prompt> [count] [play] [next] — a playlist for a
 *     description, queued right away (or just shown), with buttons to save
 *     it to your collections or as a server playlist. One that waits behind
 *     a song also has "Play now", and goes ahead of the member's own earlier
 *     AI playlists when nothing else waits.
 *   /ai radio <prompt> — endless AI radio (same as /radio prompt:).
 *
 * Premium servers and members get AI_PREMIUM_DAILY uses per server per day;
 * everyone else gets a small daily trial (services/ai/aiAccess.ts).
 */

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const ACCENT = 0x8b5cf6;
const SHOWN_TRACKS = 20;

/** Generated playlists kept for the card's buttons (in memory; lost on restart). */
interface Pending {
  playlist: AiPlaylist;
  prompt: string;
  userId: string;
  guildId: string;
  at: number;
  /** The card's small line (daily uses left). */
  notice?: string;
}
const pending = new Map<string, Pending>();
const PENDING_TTL_MS = 6 * 60 * 60 * 1000;
const PENDING_MAX = 500;

function remember(entry: Pending): string {
  const now = Date.now();
  for (const [id, p] of pending) if (now - p.at > PENDING_TTL_MS || pending.size >= PENDING_MAX) pending.delete(id);
  const id = randomBytes(6).toString("base64url");
  pending.set(id, entry);
  return id;
}

/** AI songs as stored collection tracks, matched on YouTube when they play. */
export function aiCollectionTracks(playlist: AiPlaylist, userId: string): ICollectionTrack[] {
  return playlist.tracks.map((t) => ({
    title: t.title,
    author: t.artist,
    url: `ytsearch1:${songLine(t)} audio`,
    duration: 0,
    addedAt: new Date(),
    addedBy: userId
  }));
}

/** An unsaved collection-shaped object, so the collection loader can queue it. */
function asCollection(id: string, entry: Pending): ICollection {
  return {
    _id: `ai-${id}`,
    userId: entry.userId,
    name: entry.playlist.title,
    description: entry.playlist.description,
    tracks: aiCollectionTracks(entry.playlist, entry.userId),
    isPublic: false,
    createdAt: new Date(entry.at),
    updatedAt: new Date(entry.at)
  } as unknown as ICollection;
}

/**
 * `start`: the button that starts the list: "play" queues one only shown so
 * far, "now" brings a waiting one to the front. `place`: where it waits.
 */
function buildCard(id: string, entry: Pending, start: "play" | "now" | null, place?: string): ContainerBuilder {
  const { playlist } = entry;
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  const head = [`### 🤖 ${safeText(playlist.title, 80)}`];
  if (playlist.description) head.push(safeText(playlist.description, 200));
  head.push(`-# ${i18n.__mf("ai.card.prompt", { prompt: safeText(truncate(entry.prompt, 150), 150) })}`);
  container.addTextDisplayComponents((t) => t.setContent(head.join("\n")));
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  const lines = playlist.tracks
    .slice(0, SHOWN_TRACKS)
    .map((t, i) => `\`${String(i + 1).padStart(2, " ")}.\` ${safeText(t.title, 60)} · ${safeText(t.artist, 40)}`);
  if (playlist.tracks.length > SHOWN_TRACKS) lines.push(i18n.__mf("ai.card.more", { count: playlist.tracks.length - SHOWN_TRACKS }));
  container.addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  for (const line of [place, entry.notice]) if (line) container.addTextDisplayComponents((t) => t.setContent(`-# ${line}`));

  const buttons: ButtonBuilder[] = [];
  if (start) {
    const label = i18n.__(start === "now" ? "ai.card.playNow" : "ai.card.play");
    buttons.push(new ButtonBuilder().setCustomId(`ai:${start}:${id}`).setLabel(label).setEmoji("▶️").setStyle(ButtonStyle.Primary));
  }
  buttons.push(
    new ButtonBuilder().setCustomId(`ai:save:${id}`).setLabel(i18n.__("ai.card.save")).setEmoji("💾").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ai:server:${id}`).setLabel(i18n.__("ai.card.saveServer")).setEmoji("📁").setStyle(ButtonStyle.Secondary)
  );
  container.addActionRowComponents((row) => row.setComponents(...buttons));
  return container;
}

/** A free name for `base` among the owner's collections ("Rainy Jazz", "Rainy Jazz (2)"…). */
async function freeName(owner: string, base: string): Promise<string> {
  const name = truncate(base.trim() || "AI Mix", 90);
  if (!(await collectionService.getByName(owner, name))) return name;
  for (let n = 2; n < 50; n++) {
    const candidate = `${name} (${n})`;
    if (!(await collectionService.getByName(owner, candidate))) return candidate;
  }
  return `${name} ${Date.now().toString(36)}`;
}

/** Queue the list and remember which waiting songs are its own. */
async function loadList(interaction: ButtonInteraction<"cached"> | ChatInputCommandInteraction<"cached">, id: string, entry: Pending, mode: "next" | "end") {
  const loaded = await loadCollection(interaction, asCollection(id, entry), mode, false);
  if (loaded) markAiList(loaded.tracks, id);
  return loaded;
}

/**
 * "Play now": the list's waiting songs go first and the song playing is cut
 * off, which takes what skipping it takes.
 */
async function playListNow(interaction: ButtonInteraction<"cached">, id: string, entry: Pending): Promise<unknown> {
  // Its songs go ahead of what waits: the server's rule for adding songs, which /ai itself passes in the router.
  if (!(await gate(interaction, "play"))) return noteRefusal(interaction, "playRule");
  const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
  // No song to cut off (or a game, which the loader refuses): the list is simply played.
  if (!queue || queue.deleted || isGuessGameQueue(queue) || !hasSongOn(queue)) return loadList(interaction, id, entry, "next");

  const refusal = await PlayerPanelService.getInstance().skipRefusal(interaction, queue);
  if (refusal) {
    noteRefusal(interaction, "skipRule");
    return interaction.reply({ content: refusal, flags: EPHEMERAL });
  }
  const started = () => interaction.update({ components: [buildCard(id, entry, null)], allowedMentions: { parse: [] } } as any);
  // Its turn came already, or a second press: what plays is the list.
  if (aiListOf(queue.currentTrack) === id) return started();
  if (bringListForward(queue, id)) {
    cutOffSong(queue);
    return started();
  }
  // Heard to the end or cleared: queued again, first in line.
  const cutOff = queue.currentTrack;
  const loaded = await loadList(interaction, id, entry, "next");
  if (loaded?.behind && queue.currentTrack === cutOff) cutOffSong(queue);
}

/** Lists a press is starting right now: until their songs are in the queue, a second press would add them again. */
const starting = new Set<string>();

function startFromCard(interaction: ButtonInteraction<"cached">, id: string, subcommand: string, start: () => Promise<unknown>): Promise<unknown> {
  if (starting.has(id)) return interaction.deferUpdate();
  starting.add(id);
  return pressAsCommand(interaction, { command: "ai", subcommand }, start).finally(() => starting.delete(id));
}

registerComponentHandler("ai", async (interaction, args) => {
  if (!interaction.inCachedGuild() || !interaction.isButton()) return;
  const [action, id] = args;
  const entry = pending.get(id);
  if (!entry) return interaction.reply({ content: `⌛ ${i18n.__("ai.expired")}`, flags: EPHEMERAL });

  if (action === "play") return startFromCard(interaction, id, "card:play", () => loadList(interaction, id, entry, "end"));
  if (action === "now") return startFromCard(interaction, id, "card:now", () => playListNow(interaction, id, entry));
  if (!DatabaseService.getInstance().isReady()) return interaction.reply({ content: `⚠️ ${i18n.__("collections.error")}`, flags: EPHEMERAL });

  if (action === "save" || action === "server") {
    const toServer = action === "server";
    await interaction.deferReply(toServer ? {} : { flags: EPHEMERAL });
    if (toServer && !(await canManageServerPlaylists(interaction.member as GuildMember))) {
      return interaction.editReply({ content: `🔒 ${i18n.__("playlists.needDj")}` });
    }
    const owner = toServer ? serverOwnerKey(interaction.guildId) : interaction.user.id;
    const full = await collectionLimitRefusal(owner, interaction.user.id);
    if (full) return interaction.editReply({ content: full });
    const name = await freeName(owner, entry.playlist.title);
    try {
      await collectionService.createFromTracks(owner, name, aiCollectionTracks(entry.playlist, interaction.user.id));
    } catch (error) {
      // A double click raced the first save to the same free name.
      if ((error as { code?: number })?.code !== 11000) throw error;
      return interaction.editReply({ content: i18n.__mf("collections.create.exists", { name: safeText(name, 100) }), allowedMentions: { parse: [] } });
    }
    const line = toServer
      ? `📁 ${i18n.__mf("ai.savedServer", { name: safeText(name, 100) })}`
      : `💾 ${i18n.__mf("ai.saved", { name: safeText(name, 100) })}`;
    return interaction.editReply({ content: line, allowedMentions: { parse: [] } });
  }
  return interaction.reply({ content: i18n.__("router.expired"), flags: EPHEMERAL });
});

function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(
  builder: T,
  key: string
): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

export default {
  data: new SlashCommandBuilder()
    .setName("ai")
    .setDescription(i18n.__("ai.description"))
    .setDescriptionLocalizations(descriptionLocalizations("ai.description") ?? null)
    .addSubcommand((sub) =>
      described(sub.setName("playlist"), "ai.playlist.description")
        .addStringOption((opt) => described(opt.setName("prompt"), "ai.promptOption").setRequired(true).setMaxLength(MAX_PROMPT_LENGTH))
        .addIntegerOption((opt) =>
          described(opt.setName("count"), "ai.playlist.countOption").setMinValue(MIN_AI_TRACKS).setMaxValue(MAX_AI_TRACKS)
        )
        .addBooleanOption((opt) => described(opt.setName("play"), "ai.playlist.playOption"))
        .addBooleanOption((opt) => described(opt.setName("next"), "ai.playlist.nextOption"))
    )
    .addSubcommand((sub) =>
      described(sub.setName("radio"), "ai.radio.description").addStringOption((opt) =>
        described(opt.setName("prompt"), "ai.promptOption").setRequired(true).setMaxLength(MAX_PROMPT_LENGTH)
      )
    ),
  cooldown: 10,
  category: "music",
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  /** Hidden until a Claude key is configured. */
  isAvailable: () => claudeCredits().configured,

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const prompt = interaction.options.getString("prompt", true).trim();
    if (interaction.options.getSubcommand() === "radio") return startAiRadio(interaction, prompt);
    return makePlaylist(interaction, prompt);
  }
};

async function makePlaylist(interaction: ChatInputCommandInteraction<"cached">, prompt: string) {
  const count = interaction.options.getInteger("count") ?? 20;
  const play = interaction.options.getBoolean("play") ?? true;
  const next = interaction.options.getBoolean("next") ?? false;

  // Outside voice, the member is given the time to join, before the AI is asked (like /play).
  if (play && !(await awaitVoiceJoin(interaction, `🔇 ${i18n.__("ai.notInVoice")}`))) return;
  // Premium and quota lookups hit Mongo and Discord: defer first (3-second deadline).
  // After a wait the notice is the reply, and what follows edits it.
  if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
  const access = await aiAccess(interaction.user.id, interaction.guildId);
  const bucket = genBucket(access);
  if (!(await consumeQuota(bucket, interaction.guildId, access.daily))) {
    noteRefusal(interaction, "aiQuota");
    return interaction.editReply(publicReply(aiQuotaMessage(access)));
  }

  let playlist: AiPlaylist;
  try {
    playlist = await generatePlaylist({ prompt, count, language: currentLocale(), feature: "ai_playlist" });
  } catch (error) {
    await refundQuota(bucket, interaction.guildId, access);
    const reason = error instanceof ClaudeCallError ? error.reason : "error";
    if (reason === "error") console.error("[ai] playlist failed:", error);
    noteRefusal(interaction, `ai_${reason}`);
    return interaction.editReply({ content: aiFailureMessage(reason) });
  }

  const entry: Pending = { playlist, prompt, userId: interaction.user.id, guildId: interaction.guildId, at: Date.now() };
  const id = remember(entry);
  entry.notice = (await aiTrialNote(access, interaction.guildId)) ?? undefined;

  if (!play) {
    return interaction.editReply({ components: [buildCard(id, entry, "play")], flags: V2, allowedMentions: { parse: [] } } as any);
  }
  // The loader answers in the deferred reply (queued / why not); the card follows it.
  const loaded = await loadList(interaction, id, entry, next ? "next" : "end");
  // A second list is asked for because the first was not it: it does not wait
  // for the first one's 19 songs (prod 2026-12-20..25: 4 members asked again
  // within 2 minutes and heard none of it; 3 of the 9 servers sent the bot away).
  // Decided once it is in: whoever added a song in the meantime keeps their place.
  const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
  const ahead = Boolean(loaded?.behind && !next && queue && bringAheadOfOwnLists(queue, id, interaction.user.id));
  const card = buildCard(id, entry, loaded?.behind ? "now" : null, ahead ? i18n.__("collections.load.queuedNext") : undefined);
  await interaction.followUp({ components: [card], flags: V2, allowedMentions: { parse: [] } } as any).catch((error) => {
    console.error("[ai] Could not send the playlist card:", (error as Error)?.message ?? error);
  });
}
