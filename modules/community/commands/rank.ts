import { AttachmentBuilder, type ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { formatNumber } from "../../../services/levels/view";
import { mention } from "../../../structs/commandRegistry";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { buildRankCard } from "../services/rankCard";

/** /rank [member]: the member's listening level and place in this server, as a card. */

const CARD_FILE = "rank-card.png";

export default {
  data: new SlashCommandBuilder()
    .setName("rank")
    .setDescription(i18n.__("community.rank.description"))
    .setDescriptionLocalizations(descriptionLocalizations("community.rank.description") ?? {})
    .addUserOption((option) =>
      option
        .setName("member")
        .setDescription(i18n.__("community.rank.optionMember"))
        .setDescriptionLocalizations(descriptionLocalizations("community.rank.optionMember") ?? {})
    ),
  cooldown: 5,
  category: "community" as const,

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) {
      return interaction.reply({ content: `❌ ${i18n.__("common.guild_only")}`, flags: MessageFlags.Ephemeral });
    }
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `⚠️ ${i18n.__("community.unavailable")}`, flags: MessageFlags.Ephemeral });
    }
    const user = interaction.options.getUser("member") ?? interaction.user;
    if (user.bot) {
      return interaction.reply({ content: `❌ ${i18n.__("community.rank.bot")}`, flags: MessageFlags.Ephemeral });
    }
    const self = user.id === interaction.user.id;
    const member = interaction.options.getMember("member") ?? (self ? interaction.member : interaction.guild.members.cache.get(user.id));
    await interaction.deferReply();

    try {
      const card = await buildRankCard({
        guildId: interaction.guildId,
        serverName: interaction.guild.name,
        user,
        displayName: member?.displayName ?? user.globalName ?? user.username
      });
      const lines: string[] = [];
      if (card.rank) {
        lines.push(`🏆 ${i18n.__mf("community.rank.position", { user: `<@${user.id}>`, rank: formatNumber(card.rank), total: formatNumber(card.total) })}`);
      } else {
        lines.push(self ? `🎧 ${i18n.__("community.rank.unranked")}` : `🎧 ${i18n.__mf("community.rank.unrankedOther", { user: `<@${user.id}>` })}`);
      }
      lines.push(`-# ${i18n.__mf("community.rank.more", { profile: mention("user", "profile"), leaderboard: mention("leaderboard") })}`);
      return await interaction.editReply({
        content: lines.join("\n"),
        files: [new AttachmentBuilder(card.png, { name: CARD_FILE })],
        allowedMentions: { parse: [] }
      });
    } catch (error) {
      console.warn(`[Community] /rank failed for ${user.id}:`, (error as Error)?.message ?? error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("community.unavailable")}` }).catch(() => undefined);
    }
  }
};
