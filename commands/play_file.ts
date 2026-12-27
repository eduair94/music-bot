import { ChatInputCommandInteraction, EmbedBuilder, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { GuildSettingsService } from "../services/guildSettings";
import { noteRefusal } from "../services/telemetry/events";
import { getPlaybackSettings } from "../utils/audioSettings";
import { i18n } from "../utils/i18n";
import { answer, enqueueFor, playsHere } from "../utils/playFlow";

/** Endings of files FFmpeg plays: audio, and videos (it plays their sound). */
export const PLAYABLE_EXTENSIONS = [
  '.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus',
  '.wma', '.aiff', '.ape', '.ac3', '.dts', '.alac', '.oga',
  '.webm', '.3gp', '.amr', '.tta', '.mka', '.wv', '.m4b',
  '.mp4', '.m4v', '.mov', '.mkv', '.avi'
];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase().slice(0, 10) : "";
}

/**
 * An upload the player can take: a known ending, or a file Discord labels
 * audio or video. The attachment extractor accepts both content types, so a
 * phone clip (.mp4, .mov) plays its sound; until 2026-12-12 they were refused
 * by name alone, and the one server whose first command was /play_file left
 * without hearing anything.
 */
export function isPlayableFile(attachment: { name: string; contentType?: string | null }): boolean {
  if (PLAYABLE_EXTENSIONS.includes(extensionOf(attachment.name))) return true;
  return /^(audio|video)\//i.test(attachment.contentType ?? "");
}

/**
 * /play_file command - Play an attached audio file
 * 
 * Supported formats (via FFmpeg):
 * - MP3, M4A, AAC, WAV, FLAC, OGG, OPUS
 * - WMA, AIFF, APE, AC3, DTS
 * - The sound of a video (MP4, MOV, MKV, WebM...): FFmpeg reads its audio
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
    const attachment = interaction.options.getAttachment("file", true);
    const customTitle = interaction.options.getString("title");
    const guildId = interaction.guild.id;

    if (!isPlayableFile(attachment)) {
      // The extension and type only (never the name): what people try to play.
      noteRefusal(interaction, "invalidFile", `${extensionOf(attachment.name) || "(none)"} ${attachment.contentType ?? ""}`.trim());
      return interaction.reply({
        content: `❌ ${i18n.__mf("common.invalidFileType", { formats: `\n\`\`\`\n${PLAYABLE_EXTENSIONS.join(', ')}\n\`\`\`` })}`,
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

    if (!(await playsHere({ interaction, query: attachment.url }))) return;
    const startTime = Date.now();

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
    const { track } = result;

    const embedColor = parseInt(settings.embedColor.replace("#", ""), 16);
    const isFirstTrack = result.position === 0;

    // Format file size
    const fileSizeMB = (attachment.size / 1024 / 1024).toFixed(2);

    // The file's ending, or its type when it has none ("recording" labelled audio/ogg)
    const fileExt = extensionOf(attachment.name).toUpperCase() || attachment.contentType?.split(";")[0] || "?";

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
      embed.addFields({ name: i18n.__("common.field.positionInQueue"), value: `#${result.position}`, inline: true });
    }

    // Add load time
    embed.addFields({ name: i18n.__("common.field.loadTime"), value: `${loadTime}ms`, inline: true });

    return answer(interaction, { embeds: [embed] });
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
