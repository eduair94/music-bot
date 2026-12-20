import { AttachmentBuilder, type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { ClaudeCallError, claudeCredits } from "../../../services/ai/claudeCredits";
import { imagesConfigured } from "../../../services/ai/images";
import { noteRefusal } from "../../../services/telemetry/events";
import { publicReply } from "../../../utils/aiReplies";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { imagine as makeImage, songIdea } from "../services/generate";
import { IMAGE_PROMPT_MAX, IMAGE_SIZES, IMAGE_STYLES, type ImageSize, type ImageStyle, isImageSize, isImageStyle } from "../services/prompts";
import { reserveSlot, takeDailyQuota, type UseKind } from "../services/quota";
import { screenImagePrompt, screenText } from "../services/safety";
import { described, EPHEMERAL, failureLine, imageCard, refusalReply, songCard, V2 } from "../services/ui";

/**
 * /imagine — create with AI.
 *   image <prompt> [style] [size]  an image (services/ai/images.ts: OpenAI, then Venice last).
 *     Registered only when an image key is set (OPENAI_API_KEY or VENICE_API_KEY).
 *   song <prompt> [genre]          a song idea: title, lyrics and chords, as text.
 *     No music-generation API is configured, so no audio is made and none is promised.
 */

const SONG_PROMPT_MAX = 300;

function buildData() {
  const builder = new SlashCommandBuilder()
    .setName("imagine")
    .setDescription(i18n.__("characters.imagine.description"))
    .setDescriptionLocalizations(descriptionLocalizations("characters.imagine.description") ?? null);
  if (imagesConfigured()) {
    builder.addSubcommand((sub) =>
      described(sub.setName("image"), "characters.imagine.image.description")
        .addStringOption((opt) => described(opt.setName("prompt"), "characters.imagine.promptOption").setRequired(true).setMaxLength(IMAGE_PROMPT_MAX))
        .addStringOption((opt) =>
          described(opt.setName("style"), "characters.imagine.styleOption").addChoices(
            ...(Object.keys(IMAGE_STYLES) as ImageStyle[]).map((style) => ({ name: i18n.__(`characters.imagine.styles.${style}`), value: style }))
          )
        )
        .addStringOption((opt) =>
          described(opt.setName("size"), "characters.imagine.sizeOption").addChoices(
            ...(Object.keys(IMAGE_SIZES) as ImageSize[]).map((size) => ({ name: i18n.__(`characters.imagine.sizes.${size}`), value: size }))
          )
        )
    );
  }
  return builder.addSubcommand((sub) =>
    described(sub.setName("song"), "characters.imagine.song.description")
      .addStringOption((opt) => described(opt.setName("prompt"), "characters.imagine.songPromptOption").setRequired(true).setMaxLength(SONG_PROMPT_MAX))
      .addStringOption((opt) => described(opt.setName("genre"), "characters.imagine.genreOption").setMaxLength(60))
  );
}

const imagine: Command = {
  data: buildData(),
  cooldown: 10,
  category: "ai",
  isAvailable: () => claudeCredits().configured || imagesConfigured(),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    return interaction.options.getSubcommand() === "image" ? image(interaction) : song(interaction);
  }
};

export default imagine;

/**
 * The limits both subcommands share: one at a time and bursts (answered
 * privately), then the daily quotas after deferring. Null when refused (the
 * member has been told); otherwise `refund` for when nothing was made and
 * `release` for when the request is over.
 */
async function admit(interaction: ChatInputCommandInteraction<"cached">, kind: UseKind): Promise<{ refund(): Promise<void>; release(): void } | null> {
  const slot = reserveSlot(kind, interaction.user.id, interaction.guildId);
  if (typeof slot === "string") {
    noteRefusal(interaction, `imagine_${slot}`);
    await interaction.reply(refusalReply(kind, slot));
    return null;
  }
  let admitted = false;
  try {
    await interaction.deferReply();
    const quota = await takeDailyQuota(kind, interaction.user.id, interaction.guildId);
    if (!quota.ok) {
      noteRefusal(interaction, `imagine_quota_${quota.reason}`);
      await interaction.editReply(publicReply(refusalReply(kind, quota.reason, quota.access, quota.limits)));
      return null;
    }
    admitted = true;
    return { refund: quota.allowance.refund, release: slot.release };
  } finally {
    if (!admitted) slot.release();
  }
}

async function image(interaction: ChatInputCommandInteraction<"cached">) {
  // A registration from before the key was removed: say so instead of failing.
  if (!imagesConfigured()) return interaction.reply({ content: `🎨 ${i18n.__("characters.imagine.unconfigured")}`, flags: EPHEMERAL });
  const prompt = interaction.options.getString("prompt", true).trim();
  const styleValue = interaction.options.getString("style");
  const sizeValue = interaction.options.getString("size");
  const style = styleValue && isImageStyle(styleValue) ? styleValue : null;
  const size = sizeValue && isImageSize(sizeValue) ? sizeValue : "square";
  if (screenImagePrompt(prompt)) {
    noteRefusal(interaction, "imagine_screened");
    return interaction.reply({ content: `🚫 ${i18n.__("characters.safety.imageRefused")}`, flags: EPHEMERAL });
  }
  const admitted = await admit(interaction, "image");
  if (!admitted) return;
  try {
    const { image: bytes } = await makeImage(prompt, style, size);
    const file = new AttachmentBuilder(bytes, { name: "imagine.jpg", description: prompt.slice(0, 1000) });
    const styleLabel = style ? i18n.__(`characters.imagine.styles.${style}`) : null;
    return interaction.editReply({ components: [imageCard(prompt, "imagine.jpg", styleLabel)], files: [file], flags: V2, allowedMentions: { parse: [] } });
  } catch (error) {
    await admitted.refund();
    console.warn("[Characters] image failed:", (error as Error)?.message ?? error);
    noteRefusal(interaction, "imagine_failed");
    return interaction.editReply({ content: failureLine("image") });
  } finally {
    admitted.release();
  }
}

async function song(interaction: ChatInputCommandInteraction<"cached">) {
  if (!claudeCredits().configured) return interaction.reply({ content: failureLine("unconfigured"), flags: EPHEMERAL });
  const prompt = interaction.options.getString("prompt", true).trim();
  const genre = interaction.options.getString("genre")?.trim() || null;
  if (screenText(`${prompt} ${genre ?? ""}`)) {
    noteRefusal(interaction, "imagine_screened");
    return interaction.reply({ content: `🚫 ${i18n.__("characters.safety.refused")}`, flags: EPHEMERAL });
  }
  // A song idea is one Claude call, like a character reply: it counts in the same daily quota.
  const admitted = await admit(interaction, "chat");
  if (!admitted) return;
  try {
    const idea = await songIdea(prompt, genre);
    return interaction.editReply({ components: [songCard(idea)], flags: V2, allowedMentions: { parse: [] } });
  } catch (error) {
    await admitted.refund();
    const reason = error instanceof ClaudeCallError ? error.reason : "error";
    if (reason === "error") console.error("[Characters] song idea failed:", (error as Error)?.message ?? error);
    noteRefusal(interaction, `imagine_${reason}`);
    return interaction.editReply({ content: failureLine(reason) });
  } finally {
    admitted.release();
  }
}
