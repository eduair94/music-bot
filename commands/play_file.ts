import { ChatInputCommandInteraction, EmbedBuilder, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { GuildSettingsService } from "../services/guildSettings";
import { dispatchPlay } from "../services/fleet/dispatcher";
import { noteRefusal } from "../services/telemetry/events";
import { getPlaybackSettings } from "../utils/audioSettings";
import { i18n } from "../utils/i18n";
import { enqueueFor } from "../utils/playFlow";

/**
 * /play_file command - Play an attached audio file
 * 
 * Supported formats (via FFmpeg):
 * - MP3, M4A, AAC, WAV, FLAC, OGG, OPUS
 * - WMA, AIFF, APE, AC3, DTS
 * - And many more audio formats supported by FFmpeg
 *
 * The file itself is checked here; who may play, where and how much is the
 * same pipeline as /play (utils/playFlow enqueueFor).
 */
export default {
  data: new SlashCommandBuilder()
    .setName("play_file")
    .setDescription(i18n.__("play_file.description"))
    .addAttachmentOption((option) =>
      option
        .setName("file")
        .setDescription(i18n.__("play_file.optionFile"))
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName("title")
        .setDescription(i18n.__("play_file.optionTitle"))
        .setRequired(false)
    ),
  cooldown: 3,
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const startTime = Date.now();
    const attachment = interaction.options.getAttachment("file", true);
    const customTitle = interaction.options.getString("title");
    const guildId = interaction.guild.id;

    // Validate attachment is an audio file
    const audioExtensions = [
      '.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus',
      '.wma', '.aiff', '.ape', '.ac3', '.dts', '.alac', '.oga',
      '.webm', '.3gp', '.amr', '.tta', '.mka', '.wv', '.m4b'
    ];

    const fileName = attachment.name.toLowerCase();
    const isAudioFile = audioExtensions.some(ext => fileName.endsWith(ext));

    if (!isAudioFile) {
      noteRefusal(interaction, "invalidFile");
      return interaction.reply({
        content: `❌ ${i18n.__mf("common.invalidFileType", { formats: `\n\`\`\`\n${audioExtensions.join(', ')}\n\`\`\`` })}`,
        ephemeral: true
      }).catch(console.error);
    }

    // Check file size (Discord limit is 25MB for non-boosted servers)
    const maxSize = 25 * 1024 * 1024; // 25MB in bytes
    if (attachment.size > maxSize) {
      noteRefusal(interaction, "fileTooLarge");
      return interaction.reply({
        content: `❌ ${i18n.__mf("common.fileTooLarge", { size: (attachment.size / 1024 / 1024).toFixed(2), max: 25 })}`,
        ephemeral: true
      }).catch(console.error);
    }

    // Fleet: another Bypass instance may serve the member's channel.
    if (await dispatchPlay({ interaction, query: attachment.url })) return;

    console.log(`[play_file] 📎 File asked for: "${attachment.name}" from ${attachment.url}`);
    const result = await enqueueFor(
      interaction,
      { query: attachment.url },
      { label: attachment.name, failureMessage: (error) => getErrorMessage(error, attachment.name) }
    );
    if (!result) return;

    const [settings, { quality, identity }] = await Promise.all([
      GuildSettingsService.getInstance().getSettings(guildId),
      getPlaybackSettings(interaction.user.id, guildId)
    ]);
    const loadTime = Date.now() - startTime;
    const { track, queue } = result;

    const embedColor = parseInt(settings.embedColor.replace("#", ""), 16);
    const isFirstTrack = queue.size === 0;

    // Format file size
    const fileSizeMB = (attachment.size / 1024 / 1024).toFixed(2);

    // Get file extension for icon
    const fileExt = fileName.substring(fileName.lastIndexOf('.')).toUpperCase();

    const embed = new EmbedBuilder()
      .setColor(embedColor)
      .setTitle(isFirstTrack ? `🎵 ${i18n.__("play_file.nowPlayingTitle")}` : `📎 ${i18n.__("play_file.addedTitle")}`)
      .setDescription(`**${customTitle || attachment.name}**`)
      .addFields(
        { name: i18n.__("play_file.format"), value: fileExt, inline: true },
        { name: i18n.__("play_file.size"), value: `${fileSizeMB} MB`, inline: true },
        { name: i18n.__("common.field.duration"), value: track.duration || i18n.__("common.unknown"), inline: true }
      )
      .setFooter({ text: `${quality.qualityBadge} • ${identity.displayName} • ${i18n.__mf("common.requestedBy", { user: interaction.user.username })}` });

    if (!isFirstTrack) {
      embed.addFields({ name: i18n.__("common.field.positionInQueue"), value: `#${queue.size}`, inline: true });
    }

    // Add load time
    embed.addFields({ name: i18n.__("common.field.loadTime"), value: `${loadTime}ms`, inline: true });

    return interaction.editReply({ embeds: [embed] }).catch(console.error);
  }
};

/** How a failure to load the file is worded (failures the player has a code for are worded as /play words them). */
function getErrorMessage(error: any, fileName: string): string {
  const message = error.message?.toLowerCase() || '';

  if (message.includes("no results") || message.includes("not found")) {
    return `❌ ${i18n.__mf("play_file.error.load", { name: `**${fileName}**` })}`;
  }
  if (message.includes("timeout")) {
    return `❌ ${i18n.__("play_file.error.timeout")}`;
  }
  if (message.includes("403") || message.includes("forbidden")) {
    return `❌ ${i18n.__("play_file.error.forbidden")}`;
  }
  if (message.includes("404")) {
    return `❌ ${i18n.__("play_file.error.notFound")}`;
  }

  return error.message ? `❌ ${error.message}` : `❌ ${i18n.__("play_file.error.generic")}`;
}
