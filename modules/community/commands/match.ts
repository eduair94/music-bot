import { type ChatInputCommandInteraction, type GuildMember, MessageFlags, SlashCommandBuilder, type User } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { WINDOW_DAYS } from "../services/listeningLogic";
import { buildMatchView, type MatchMember } from "../services/matchView";
import { NO_MENTIONS, V2_FLAGS } from "../services/views";

/** /match <member>: how alike two members' music is, from this server's last 30 days. */

function asMatchMember(user: User, member: GuildMember | null | undefined): MatchMember {
  return {
    id: user.id,
    name: member?.displayName ?? user.globalName ?? user.username,
    avatarUrl: (member ?? user).displayAvatarURL({ extension: "png", size: 128 })
  };
}

export default {
  data: new SlashCommandBuilder()
    .setName("match")
    .setDescription(i18n.__("community.match.description"))
    .setDescriptionLocalizations(descriptionLocalizations("community.match.description") ?? {})
    .addUserOption((option) =>
      option
        .setName("member")
        .setDescription(i18n.__("community.match.optionMember"))
        .setDescriptionLocalizations(descriptionLocalizations("community.match.optionMember") ?? {})
        .setRequired(true)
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
    const other = interaction.options.getUser("member", true);
    if (other.bot) return interaction.reply({ content: `❌ ${i18n.__("community.match.bot")}`, flags: MessageFlags.Ephemeral });
    if (other.id === interaction.user.id) {
      return interaction.reply({ content: `🪞 ${i18n.__("community.match.self")}`, flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply();
    try {
      const me = asMatchMember(interaction.user, interaction.member);
      const them = asMatchMember(other, interaction.options.getMember("member") ?? interaction.guild.members.cache.get(other.id));
      const result = await buildMatchView(interaction.guildId, me, them);
      if (!result.ok) {
        const lines = result.short.map((s) =>
          i18n.__mf("community.match.shortMember", { user: `<@${s.member.id}>`, minutes: s.minutes })
        );
        return await interaction.editReply({
          content: [`🎧 ${i18n.__mf("community.match.notEnough", { days: WINDOW_DAYS })}`, ...lines.map((l) => `• ${l}`)].join("\n"),
          allowedMentions: NO_MENTIONS
        });
      }
      return await interaction.editReply({ components: result.components, flags: V2_FLAGS, allowedMentions: NO_MENTIONS } as any);
    } catch (error) {
      console.warn("[Community] /match failed:", (error as Error)?.message ?? error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("community.unavailable")}` }).catch(() => undefined);
    }
  }
};
