import { ChatInputCommandInteraction, EmbedBuilder, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { dispatchPlay } from "../services/fleet/dispatcher";
import { bridgeServiceOf } from "../services/linkBridge";
import { SpotifyService, SpotifyTrack } from "../services/spotify";
import { getPlaybackSettings } from "../utils/audioSettings";
import { SPOTIFY_PROVIDER_HOST } from "../shared/links";
import { isHttpUrl, safeText } from "../utils/format";
import { i18n } from "../utils/i18n";
import { enqueueFor, PlayRejection } from "../utils/playFlow";

/**
 * /play_spotify command - Search and play music from Spotify
 * 
 * Features:
 * - Search directly on Spotify using query
 * - Plays the best match from Spotify
 * - Supports Spotify tracks, albums, and playlists
 * - Uses discord-player's Spotify integration
 *
 * Who may play, where and how much is the same pipeline as /play
 * (utils/playFlow enqueueFor); only the Spotify lookup and the confirmation
 * are this command's own.
 */
const SPOTIFY_GREEN = 0x1db954;

export default {
  data: new SlashCommandBuilder()
    .setName("play_spotify")
    .setDescription(i18n.__("play_spotify.description"))
    .addStringOption((option) => 
      option
        .setName("query")
        .setDescription(i18n.__("play_spotify.optionQuery"))
        .setRequired(true)
    ),
  cooldown: 1,
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  
  async execute(interaction: ChatInputCommandInteraction, input?: string) {
    if (!interaction.inCachedGuild()) return;
    const startTime = Date.now();
    const query = (interaction.options.getString("query") || input || "").trim();
    const isLink = isHttpUrl(query);

    // Fleet: another Bypass instance may serve the member's channel.
    if (await dispatchPlay({ interaction, query })) return;

    // A link is played as /play plays it. Words are looked up on Spotify,
    // and the song found is searched on YouTube by name and artist.
    const spotify: { song: SpotifyTrack | null } = { song: null };
    const result = await enqueueFor(
      interaction,
      {
        query,
        resolve: isLink
          ? undefined
          : async (words) => {
              console.log(`[play_spotify] 🔍 Searching Spotify for: "${words}"`);
              const song = await SpotifyService.getInstance().searchTrack(words);
              if (!song) {
                throw new PlayRejection("noResults", {
                  message: `❌ ${i18n.__mf("play_spotify.noResults", { query: `**${safeText(words, 80)}**` })}`
                });
              }
              console.log(`[play_spotify] ✅ Found: "${song.name}" by ${song.artist}`);
              spotify.song = song;
              return `${song.name} ${song.artist}`;
            }
      },
      { failureMessage: (error) => getErrorMessage(error, query) }
    );
    if (!result) return;

    const { quality, identity } = await getPlaybackSettings(interaction.user.id, interaction.guild.id);
    const loadTime = Date.now() - startTime;
    const { track, playlist, searchResult } = result;
    const unknown = i18n.__("common.unknown");
    const embed = new EmbedBuilder().setColor(SPOTIFY_GREEN).setFooter({
      text: `${quality.qualityBadge} • ${identity.displayName} • ${i18n.__mf("common.requestedBy", { user: interaction.user.username })} • ${i18n.__mf("common.poweredBy", { provider: SPOTIFY_PROVIDER_HOST })}`
    });

    if (playlist !== null && bridgeServiceOf(query) === "spotify" && query.includes("/playlist/")) {
      embed
        .setTitle(`📋 ${i18n.__("play_spotify.playlistAdded")}`)
        .setDescription(`**[${playlist.title || i18n.__("play_spotify.playlistFallback")}](${playlist.url || query})**`)
        .addFields(
          { name: i18n.__("common.field.tracks"), value: i18n.__mf("play_spotify.songs", { count: searchResult.tracks.length }), inline: true },
          { name: i18n.__("common.field.source"), value: "🎵 Spotify", inline: true },
          { name: i18n.__("common.field.loadTime"), value: `${loadTime}ms`, inline: true },
          {
            name: `▶️ ${i18n.__("play_spotify.nowPlaying")}`,
            value: i18n.__mf("play_spotify.trackBy", { title: `**${track.title}**`, author: track.author || unknown }),
            inline: false
          }
        )
        .setThumbnail(playlist.thumbnail || track.thumbnail || null);
    } else {
      // A song looked up on Spotify is named as Spotify names it; a link, as the player found it.
      const song = spotify.song
        ? { title: `**${spotify.song.name}**`, artist: spotify.song.artist, duration: spotify.song.durationFormatted, art: spotify.song.albumArt }
        : {
            // A song matched from a link has no web address until it is about to play.
            title: isHttpUrl(track.url) ? `**[${track.title}](${track.url})**` : `**${track.title}**`,
            artist: track.author || unknown,
            duration: track.duration || unknown,
            art: track.thumbnail || null
          };
      // An album's first song starts now with the rest queued behind it: the queue's size says nothing of this song.
      const isFirstTrack = result.position === 0;
      embed
        .setTitle(isFirstTrack ? `🎵 ${i18n.__("play_spotify.nowPlayingTitle")}` : `➕ ${i18n.__("play_spotify.addedTitle")}`)
        .setDescription(song.title)
        .addFields(
          { name: i18n.__("common.field.artist"), value: song.artist, inline: true },
          { name: i18n.__("common.field.duration"), value: song.duration, inline: true },
          { name: i18n.__("common.field.loadTime"), value: `${loadTime}ms`, inline: true }
        )
        .setThumbnail(song.art);
      if (!isFirstTrack) {
        embed.addFields({ name: i18n.__("common.field.positionInQueue"), value: `#${result.position}`, inline: true });
      }
    }

    return interaction.editReply({ embeds: [embed] }).catch(console.error);
  }
};

/** How a failure the player has no code for is worded (the coded ones are worded as /play words them). */
function getErrorMessage(error: any, query: string): string {
  const message = error.message?.toLowerCase() || '';
  
  if (message.includes("no results")) {
    return i18n.__mf("play.errorNoResults", { url: `<${query}>` });
  }
  if (message.includes("sign in") || message.includes("login")) {
    return `❌ ${i18n.__("play_spotify.error.auth")}`;
  }
  if (message.includes("premium") || message.includes("subscription")) {
    return `❌ ${i18n.__("play_spotify.error.premium")}`;
  }
  if (message.includes("private")) {
    return `❌ ${i18n.__("play_spotify.error.private")}`;
  }
  if (message.includes("unavailable") || message.includes("not available")) {
    return `❌ ${i18n.__("play_spotify.error.region")}`;
  }
  
  return error.message ? `❌ ${error.message}` : `❌ ${i18n.__("play_spotify.error.generic")}`;
}