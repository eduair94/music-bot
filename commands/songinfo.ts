import { ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";
import { DiscordPlayerService, isGuessGameQueue } from "../services/discordPlayer";
import { compactNumber, pitchName, SongInfo, songInfo } from "../services/songInfo";
import { SPOTIFY_DATA_SITE } from "../services/spotifyData";
import { safeText } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { parseTrackForLyrics } from "../utils/lyricsQuery";

const SPOTIFY_GREEN = 0x1db954;

function percent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

/** The /songinfo card: cover, stats lines, credits, next concert, links. */
export function buildSongInfoView(info: SongInfo, locale: string): ContainerBuilder {
  const n = (value: number) => compactNumber(value, locale);
  const artists = info.artists.map((a) => a.name).join(", ");
  const spotifyUrl = `https://open.spotify.com/track/${info.id}`;
  const header = [`-# ℹ️ ${i18n.__("trackStats.title")}`, `### [${safeText(info.title, 90)}](${spotifyUrl})`, safeText(artists, 120)];
  if (info.album) header.push(`-# 💿 ${safeText(info.album, 90)}`);

  const stats: string[] = [];
  if (info.plays !== null) {
    stats.push(`▶️ ${i18n.__mf("trackStats.plays", { count: info.plays >= 1000 ? n(info.plays) : i18n.__("trackStats.under1000") })}`);
  }
  if (info.artist?.monthlyListeners) {
    const rank = info.artist.worldRank ? ` · ${i18n.__mf("trackStats.worldRank", { rank: info.artist.worldRank })}` : "";
    stats.push(`👥 ${i18n.__mf("trackStats.monthlyListeners", { artist: safeText(info.artist.name, 60), count: n(info.artist.monthlyListeners) })}${rank}`);
  }
  if (info.features) {
    const f = info.features;
    const key = pitchName(f.key);
    const sound = [`🥁 ${Math.round(f.tempo)} BPM`];
    if (key) sound.push(`🎼 ${key} ${i18n.__(f.mode === 1 ? "trackStats.major" : "trackStats.minor")}`);
    stats.push(sound.join(" · "));
    stats.push(
      [
        `⚡ ${i18n.__mf("trackStats.energy", { value: percent(f.energy) })}`,
        `💃 ${i18n.__mf("trackStats.danceability", { value: percent(f.danceability) })}`,
        `😊 ${i18n.__mf("trackStats.mood", { value: percent(f.valence) })}`
      ].join(" · ")
    );
  }

  const credits: string[] = [];
  if (info.writers.length) credits.push(`✍️ ${i18n.__mf("trackStats.writers", { names: safeText(info.writers.slice(0, 6).join(", "), 200) })}`);
  if (info.producers.length) credits.push(`🎚️ ${i18n.__mf("trackStats.producers", { names: safeText(info.producers.slice(0, 6).join(", "), 200) })}`);
  if (info.concert) {
    const when = `<t:${Math.floor(Date.parse(info.concert.date) / 1000)}:D>`;
    const where = info.concert.city ? ` · ${safeText(info.concert.city, 60)}` : "";
    const label = info.concert.url ? `[${safeText(info.concert.title, 60)}](${info.concert.url})` : safeText(info.concert.title, 60);
    credits.push(`🎤 ${i18n.__mf("trackStats.nextConcert", { concert: `${label} · ${when}${where}` })}`);
  }

  const container = new ContainerBuilder().setAccentColor(SPOTIFY_GREEN);
  const top = header.join("\n");
  if (info.cover) {
    container.addSectionComponents((s) => s.addTextDisplayComponents((t) => t.setContent(top)).setThumbnailAccessory((th) => th.setURL(info.cover!)));
  } else {
    container.addTextDisplayComponents((t) => t.setContent(top));
  }
  if (stats.length || credits.length) {
    container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents((t) => t.setContent([...stats, ...credits].join("\n")));
  }
  container.addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${SPOTIFY_DATA_SITE}/tracks/${info.id}`).setEmoji("📈").setLabel(i18n.__("trackStats.fullStats")),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(spotifyUrl).setLabel(i18n.__("trackStats.openSpotify"))
    )
  );
  return container;
}

/**
 * /songinfo [song] — Spotify stats for what's playing or any song: lifetime
 * plays, the artist's monthly listeners and world rank, tempo, key, feel,
 * writers, producers and the next concert (services/songInfo.ts).
 */
export default {
  data: new SlashCommandBuilder()
    .setName("songinfo")
    .setDescription(i18n.__("trackStats.description"))
    .setDescriptionLocalizations(descriptionLocalizations("trackStats.description") ?? {})
    .addStringOption((option) =>
      option
        .setName("song")
        .setDescription(i18n.__("trackStats.optionSong"))
        .setDescriptionLocalizations(descriptionLocalizations("trackStats.optionSong") ?? {})
        .setMaxLength(200)
    ),
  cooldown: 4,
  category: "info",
  userInstallable: true,

  async execute(interaction: ChatInputCommandInteraction) {
    const query = interaction.options.getString("song")?.trim();
    const queue = interaction.guildId ? DiscordPlayerService.getInstance().getQueue(interaction.guildId) : null;
    const track = queue && !queue.deleted ? queue.currentTrack : null;

    if (!query && !track) {
      return interaction.reply({ content: `ℹ️ ${i18n.__("trackStats.needSong")}`, flags: MessageFlags.Ephemeral });
    }
    if (!query && isGuessGameQueue(queue)) {
      return interaction.reply({ content: `🎮 ${i18n.__("lyrics.liveNotDuringGame")}`, flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply();

    const lookup = query ? { title: query, artist: "" } : parseTrackForLyrics(track!.title, track!.author || "");
    const durationSec = !query && track?.durationMS ? Math.round(track.durationMS / 1000) : null;
    const info = await songInfo({ title: lookup.title, artist: lookup.artist, durationSec }).catch(() => null);
    if (!info) {
      return interaction.editReply({ content: `ℹ️ ${i18n.__mf("trackStats.notFound", { title: safeText(query ?? track!.title, 80) })}` });
    }
    return interaction.editReply({ components: [buildSongInfoView(info, interaction.locale)], flags: MessageFlags.IsComponentsV2 } as any);
  }
};
