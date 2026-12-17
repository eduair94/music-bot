import { type AutocompleteInteraction, type ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { leaderboard } from "../../../structs/leaderboards";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { MAX_PAGES, SERVER_VIEW } from "../services/leaderboardLogic";
import { buildView, defaultView, matchViews, NO_MENTIONS, V2_FLAGS, viewChoices } from "../services/views";

/**
 * /leaderboard [board] [page]: every board feature modules register
 * (structs/leaderboards.ts) plus the server's last 30 days. Boards register at
 * setup, after this command is built, so the board option is autocompleted
 * from the registry at the moment someone types rather than fixed choices.
 */

export default {
  data: new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription(i18n.__("community.leaderboard.description"))
    .setDescriptionLocalizations(descriptionLocalizations("community.leaderboard.description") ?? {})
    .addStringOption((option) =>
      option
        .setName("board")
        .setDescription(i18n.__("community.leaderboard.optionBoard"))
        .setDescriptionLocalizations(descriptionLocalizations("community.leaderboard.optionBoard") ?? {})
        .setMaxLength(32)
        .setAutocomplete(true)
    )
    .addIntegerOption((option) =>
      option
        .setName("page")
        .setDescription(i18n.__("community.leaderboard.optionPage"))
        .setDescriptionLocalizations(descriptionLocalizations("community.leaderboard.optionPage") ?? {})
        .setMinValue(1)
        .setMaxValue(MAX_PAGES)
    ),
  cooldown: 3,
  category: "community" as const,

  async autocomplete(interaction: AutocompleteInteraction) {
    return interaction.respond(matchViews(String(interaction.options.getFocused() ?? "")));
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) {
      return interaction.reply({ content: `❌ ${i18n.__("common.guild_only")}`, flags: MessageFlags.Ephemeral });
    }
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `⚠️ ${i18n.__("community.unavailable")}`, flags: MessageFlags.Ephemeral });
    }
    const asked = interaction.options.getString("board")?.trim().toLowerCase();
    if (asked && asked !== SERVER_VIEW && !leaderboard(asked)) {
      const list = viewChoices().map((v) => `${v.emoji} \`${v.id}\` ${v.name}`).join("\n");
      return interaction.reply({ content: `❌ ${i18n.__mf("community.leaderboard.unknownBoard", { board: asked.slice(0, 32) })}\n${list}`, flags: MessageFlags.Ephemeral });
    }
    const page = (interaction.options.getInteger("page") ?? 1) - 1;

    await interaction.deferReply();
    try {
      const view = await buildView({ id: interaction.guildId, name: interaction.guild.name }, asked ?? defaultView(), page, interaction.user.id);
      return await interaction.editReply({ ...view, flags: V2_FLAGS, allowedMentions: NO_MENTIONS } as any);
    } catch (error) {
      console.warn("[Community] /leaderboard failed:", (error as Error)?.message ?? error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("community.unavailable")}` }).catch(() => undefined);
    }
  }
};
