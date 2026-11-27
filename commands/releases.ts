import { useQueue } from "discord-player";
import {
  ActionRowBuilder,
  AutocompleteInteraction,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  ContainerBuilder,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
  TextChannel
} from "discord.js";
import type { Command } from "../interfaces/Command";
import { dispatchPlay } from "../services/fleet/dispatcher";
import { PlayHistoryService } from "../services/playHistory";
import { releases } from "../services/releases";
import { RELEASE_ACCENT } from "../services/releases/card";
import { artistAutocomplete, buildArtistControls, buildFollowedReply, buildFollowList, buildLatestFeed } from "../services/releases/views";
import type { Owner } from "../services/releases/follows";
import type { PrefsRecord } from "../services/releases/types";
import { SpotifyService } from "../services/spotify";
import { registerComponentHandler, type ComponentInteraction } from "../structs/componentRouter";
import { SITE_URL } from "../shared/links";
import { isSpotifyId, LIMITS, type ArtistSummary, type ReleaseFilters } from "../shared/releases";
import { safeText, truncate } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { buildPlayReply, enqueue, playErrorMessage, playGate, PlayRejection, playRejectionMessage } from "../utils/playFlow";

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };
const FILTER_KEYS: (keyof ReleaseFilters)[] = ["albums", "singles", "compilations", "features"];

function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(builder: T, key: string): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

const me = (userId: string): Owner => ({ type: "user", id: userId });
/** A one-line V2 container (V2 messages can't be edited back to plain content). */
const note = (content: string) => new ContainerBuilder().setAccentColor(RELEASE_ACCENT).addTextDisplayComponents((t) => t.setContent(content));
const failureText = (reason: "not_found" | "limit" | "invalid" | "unavailable") =>
  reason === "limit"
    ? `⚠️ ${i18n.__mf("releases.limit", { limit: LIMITS.personalFollows })}`
    : reason === "unavailable"
      ? `⚠️ ${i18n.__("releases.unavailable")}`
      : `🔎 ${i18n.__("releases.notFound")}`;

/** Prefs for the user, remembering the language they use with the bot (DMs have none). */
async function touchPrefs(userId: string, locale: string | undefined): Promise<PrefsRecord> {
  const { store } = releases();
  const prefs = await store.getPrefs(userId);
  if (locale && prefs.locale !== locale) return store.updatePrefs(userId, { locale });
  return prefs;
}

/** Up to 3 of the member's most played artists in this server, matched on Spotify. */
async function suggestionsFor(guildId: string | null, userId: string): Promise<ArtistSummary[]> {
  if (!guildId) return [];
  try {
    const records = await PlayHistoryService.getInstance().recent(guildId, userId);
    const counts = new Map<string, number>();
    for (const r of records) {
      const author = (r.author ?? "").replace(/\s*-\s*Topic$/i, "").trim();
      if (author) counts.set(author, (counts.get(author) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
    const { source } = releases();
    const found = await Promise.all(top.map((name) => source.searchArtists(name, 1).then((list) => list[0] ?? null).catch(() => null)));
    const seen = new Set<string>();
    return found.filter((a): a is ArtistSummary => Boolean(a) && !seen.has(a!.id) && Boolean(seen.add(a!.id)));
  } catch {
    return [];
  }
}

async function listView(userId: string, page: number, guildId: string | null, prefs?: PrefsRecord) {
  const { follows, store } = releases();
  const list = await follows.list(me(userId));
  const p = prefs ?? (await store.getPrefs(userId));
  const suggestions = list.length === 0 ? await suggestionsFor(guildId, userId) : [];
  return buildFollowList(list, page, p, suggestions);
}

async function followAndReply(interaction: ChatInputCommandInteraction | ComponentInteraction, ref: string): Promise<unknown> {
  const { follows } = releases();
  const prefs = await touchPrefs(interaction.user.id, interaction.locale);
  const outcome = await follows.follow(me(interaction.user.id), ref, interaction.user.id);
  if (!outcome.ok) return interaction.editReply({ content: failureText(outcome.reason), components: [], allowedMentions: NO_PINGS });
  return interaction.editReply({ components: [buildFollowedReply(outcome, prefs)], flags: V2, allowedMentions: NO_PINGS } as any);
}

// ------------------------------------------------------------- components

async function names(ids: string[]): Promise<string> {
  const { source } = releases();
  const found = await Promise.all(ids.map((id) => source.artist(id).catch(() => null)));
  return found.map((a, i) => safeText(a?.name ?? ids[i], 60)).join(", ");
}

async function playRelease(interaction: ButtonInteraction, releaseId: string): Promise<unknown> {
  const url = `https://open.spotify.com/album/${releaseId}`;
  if (!isSpotifyId(releaseId) || /^0+$/.test(releaseId)) {
    return interaction.reply({ content: i18n.__("releases.playUnknown"), flags: EPHEMERAL });
  }
  if (!interaction.inCachedGuild()) {
    return interaction.reply({ content: `🎧 ${i18n.__mf("releases.playInServer", { url })}`, flags: EPHEMERAL, allowedMentions: NO_PINGS });
  }
  const member = interaction.member as GuildMember;
  const gate = await playGate(interaction.guildId, member).catch(() => null);
  if (gate) return interaction.reply({ content: playRejectionMessage(gate, url), flags: EPHEMERAL, allowedMentions: NO_PINGS });

  await interaction.deferReply({ flags: EPHEMERAL });
  if (await dispatchPlay({ interaction, query: url, ephemeral: true })) return;
  try {
    const result = await enqueue({
      guild: interaction.guild,
      member,
      voiceChannel: member.voice.channel,
      textChannel: (interaction.channel ?? interaction.guild.systemChannel) as TextChannel | null,
      query: url
    });
    return interaction.editReply({ components: [buildPlayReply(result, url, result.qualityBadge)], flags: V2, allowedMentions: NO_PINGS } as any);
  } catch (error) {
    const content = error instanceof PlayRejection ? playRejectionMessage(error, url) : playErrorMessage(error, url);
    return interaction.editReply({ content, allowedMentions: NO_PINGS });
  }
}

/** Follow the artist(s) of the song playing in this server. */
async function followCurrentTrack(interaction: ButtonInteraction): Promise<unknown> {
  await interaction.deferReply({ flags: EPHEMERAL });
  const track = interaction.guildId ? useQueue(interaction.guildId)?.currentTrack : null;
  if (!track) return interaction.editReply({ content: `ℹ️ ${i18n.__("player.nothingPlaying")}` });
  const author = (track.author ?? "").replace(/\s*-\s*Topic$/i, "").trim();
  const match = await SpotifyService.getInstance()
    .searchTrack(`${track.title} ${author}`.trim())
    .catch(() => null);
  const artistId = match?.artistIds?.[0];
  if (!artistId) {
    // Fall back to the uploader / author as an artist name.
    const byName = author ? (await releases().source.searchArtists(author, 1).catch(() => []))[0] : undefined;
    if (!byName) return interaction.editReply({ content: `🔎 ${i18n.__("releases.trackNoArtist")}` });
    return followAndReply(interaction, byName.id);
  }
  return followAndReply(interaction, artistId);
}

registerComponentHandler("releases", async (interaction, args) => {
  if (!interaction.isButton()) return;
  const [action, target, extra] = args;
  const userId = interaction.user.id;
  const { follows, store } = releases();

  switch (action) {
    case "play":
      return playRelease(interaction, target ?? "");

    case "followtrack":
      return followCurrentTrack(interaction);

    case "follow": {
      const ids = (target ?? "").split(",").filter(isSpotifyId);
      if (ids.length === 0) return;
      await interaction.deferReply({ flags: EPHEMERAL });
      if (ids.length === 1) return followAndReply(interaction, ids[0]);
      // A collab: let the reader pick who to follow.
      const { source } = releases();
      const artists = (await Promise.all(ids.map((id) => source.artist(id).catch(() => null)))).filter((a): a is ArtistSummary => Boolean(a));
      const row = new ActionRowBuilder<ButtonBuilder>().setComponents(
        ...artists.map((a) => new ButtonBuilder().setCustomId(`releases:follow:${a.id}`).setEmoji("🔔").setLabel(truncate(a.name, 80)).setStyle(ButtonStyle.Secondary))
      );
      return interaction.editReply({ content: i18n.__("releases.pickArtist"), components: artists.length ? [row] : [] });
    }

    case "undo":
    case "unfollow": {
      if (!isSpotifyId(target ?? "")) return;
      const removed = await follows.unfollow(me(userId), target);
      const artist = await names([target]);
      if (!removed) return interaction.reply({ content: i18n.__("releases.notFollowing"), flags: EPHEMERAL });
      const content = action === "undo" ? i18n.__mf("releases.undone", { artist }) : i18n.__mf("releases.unfollowed", { artist });
      if (interaction.message.flags.has(V2)) return interaction.update({ components: [note(content)], allowedMentions: NO_PINGS } as any);
      return interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });
    }

    case "mute":
    case "unmute": {
      const ids = (target ?? "").split(",").filter(isSpotifyId);
      const muted = action === "mute";
      const changed: string[] = [];
      for (const id of ids) if (await follows.setMuted(me(userId), id, muted)) changed.push(id);
      if (changed.length === 0) return interaction.reply({ content: i18n.__("releases.notFollowing"), flags: EPHEMERAL });
      // From the manage panel: redraw it. From a DM card: answer privately.
      const follow = (await store.listFollows("user", userId)).find((f) => f.artistId === changed[0]);
      if (interaction.message.flags.has(EPHEMERAL) && follow && changed.length === 1) {
        return interaction.update({ components: [buildArtistControls(follow)], allowedMentions: NO_PINGS } as any);
      }
      const artists = await names(changed);
      return interaction.reply({ content: i18n.__mf(muted ? "releases.muted" : "releases.unmuted", { artists }), flags: EPHEMERAL, allowedMentions: NO_PINGS });
    }

    case "manage": {
      if (!isSpotifyId(target ?? "")) return;
      const follow = (await store.listFollows("user", userId)).find((f) => f.artistId === target);
      if (!follow) return interaction.reply({ content: i18n.__("releases.notFollowing"), flags: EPHEMERAL });
      return interaction.reply({ components: [buildArtistControls(follow)], flags: V2 | EPHEMERAL, allowedMentions: NO_PINGS } as any);
    }

    case "filter": {
      const key = extra as keyof ReleaseFilters;
      if (!isSpotifyId(target ?? "") || !FILTER_KEYS.includes(key)) return;
      const follow = (await store.listFollows("user", userId)).find((f) => f.artistId === target);
      if (!follow) return interaction.reply({ content: i18n.__("releases.notFollowing"), flags: EPHEMERAL });
      const filters = { ...follow.filters, [key]: !follow.filters[key] };
      await follows.setFilters(me(userId), target, filters);
      return interaction.update({ components: [buildArtistControls({ ...follow, filters })], allowedMentions: NO_PINGS } as any);
    }

    case "page": {
      await interaction.deferUpdate();
      return interaction.editReply({ components: [await listView(userId, Number(target) || 0, interaction.guildId)], allowedMentions: NO_PINGS } as any);
    }

    case "dm": {
      const prefs = await store.updatePrefs(userId, { dm: target === "on" });
      await interaction.deferUpdate();
      return interaction.editReply({ components: [await listView(userId, 0, interaction.guildId, prefs)], allowedMentions: NO_PINGS } as any);
    }
  }
});

// ------------------------------------------------------------- command

const command: Command = {
  category: "playlists",
  userInstallable: true,
  data: described(new SlashCommandBuilder().setName("releases"), "releases.description")
    .addSubcommand((sub) =>
      described(sub.setName("follow"), "releases.sub.follow").addStringOption((opt) =>
        described(opt.setName("artist"), "releases.opt.artist").setRequired(true).setAutocomplete(true).setMaxLength(200)
      )
    )
    .addSubcommand((sub) =>
      described(sub.setName("unfollow"), "releases.sub.unfollow").addStringOption((opt) =>
        described(opt.setName("artist"), "releases.opt.followed").setRequired(true).setAutocomplete(true)
      )
    )
    .addSubcommand((sub) => described(sub.setName("list"), "releases.sub.list"))
    .addSubcommand((sub) => described(sub.setName("latest"), "releases.sub.latest"))
    .addSubcommand((sub) =>
      described(sub.setName("alerts"), "releases.sub.alerts").addBooleanOption((opt) => described(opt.setName("dm"), "releases.opt.dm").setRequired(true))
    ),

  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    const sub = interaction.options.getSubcommand(false);
    if (sub === "unfollow") {
      const q = String(focused.value).toLowerCase();
      const list = await releases().store.listFollows("user", interaction.user.id);
      return interaction.respond(
        list
          .filter((f) => f.artistName.toLowerCase().includes(q))
          .slice(0, 25)
          .map((f) => ({ name: truncate(f.artistName, 100), value: f.artistId }))
      );
    }
    return interaction.respond(await artistAutocomplete(String(focused.value), releases().source));
  },

  async execute(interaction: ChatInputCommandInteraction) {
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      switch (sub) {
        case "follow":
          return await followAndReply(interaction, interaction.options.getString("artist", true));
        case "unfollow": {
          const ref = interaction.options.getString("artist", true);
          const artistId = isSpotifyId(ref) ? ref : (await releases().store.listFollows("user", userId)).find((f) => f.artistName.toLowerCase() === ref.toLowerCase())?.artistId;
          if (!artistId || !(await releases().follows.unfollow(me(userId), artistId))) {
            return await interaction.editReply({ content: i18n.__("releases.notFollowing") });
          }
          return await interaction.editReply({ content: i18n.__mf("releases.unfollowed", { artist: await names([artistId]) }), allowedMentions: NO_PINGS });
        }
        case "list": {
          const prefs = await touchPrefs(userId, interaction.locale);
          return await interaction.editReply({ components: [await listView(userId, 0, interaction.guildId, prefs)], flags: V2, allowedMentions: NO_PINGS } as any);
        }
        case "latest": {
          await touchPrefs(userId, interaction.locale);
          return await interaction.editReply({ components: [buildLatestFeed(await releases().follows.latestFeed(userId, 30))], flags: V2, allowedMentions: NO_PINGS } as any);
        }
        case "alerts": {
          const dm = interaction.options.getBoolean("dm", true);
          await releases().store.updatePrefs(userId, { dm, locale: interaction.locale });
          return await interaction.editReply({ content: dm ? i18n.__("releases.dmOn") : i18n.__mf("releases.dmOff", { url: `${SITE_URL}/releases` }) });
        }
      }
    } catch (error) {
      console.error(`[releases] /releases ${sub} failed:`, error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("releases.error")}`, components: [] }).catch(() => undefined);
    }
  }
};

export default command;
