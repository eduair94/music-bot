import { type ChatInputCommandInteraction, GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { TelemetryService } from "../../../services/telemetry";
import { passEvent } from "../../../services/telemetry/events";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { showEarned } from "../services/news";
import { grantBadges } from "../services/progress";
import { buildTab, NO_MENTIONS, V2_FLAGS } from "../services/views";

/** /pass: today's and this week's music tasks, badges, card skins, the week's ranking and the personal invite link. */
export default {
  data: new SlashCommandBuilder()
    .setName("pass")
    .setDescription(i18n.__("rewards.description"))
    .setDescriptionLocalizations(descriptionLocalizations("rewards.description") ?? {}),
  cooldown: 5,
  category: "community" as const,

  async execute(interaction: ChatInputCommandInteraction) {
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `⚠️ ${i18n.__("rewards.unavailable")}`, flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const { user, guildId, member } = interaction;
      const name = (member instanceof GuildMember ? member.displayName : null) ?? user.globalName ?? user.username;
      TelemetryService.getInstance().record(passEvent({ event: "open", guildId, userId: user.id, source: "command" }));
      const badges = await grantBadges(user.id);
      if (guildId) showEarned(guildId, [{ userId: user.id, tasks: [], badges }]);
      return await interaction.editReply({ ...(await buildTab("tasks", { user, name, guildId })), flags: V2_FLAGS, allowedMentions: NO_MENTIONS });
    } catch (error) {
      console.warn("[Rewards] /pass failed:", (error as Error)?.message ?? error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("rewards.unavailable")}` });
    }
  }
};
