import { ActionRowBuilder, ButtonBuilder, ButtonStyle, CommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { i18n } from "../utils/i18n";
import { SITE_URL } from "../shared/links";

export default {
  data: new SlashCommandBuilder()
    .setName("dashboard")
    .setDescription(i18n.__("dashboard.description")),
  cooldown: 5,
  async execute(interaction: CommandInteraction) {
    const dashboardUrl = process.env.DASHBOARD_URL || SITE_URL;
    
    const embed = new EmbedBuilder()
      .setTitle(`🎛️ ${i18n.__("dashboard.title")}`)
      .setDescription(i18n.__("dashboard.embedDescription"))
      .setColor("#F8AA2A")
      .addFields(
        {
          name: `✨ ${i18n.__("dashboard.features")}`,
          value: i18n.__("dashboard.featuresList"),
          inline: false
        }
      )
      .setFooter({ text: i18n.__("dashboard.footer") })
      .setTimestamp();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel(i18n.__("dashboard.open"))
        .setStyle(ButtonStyle.Link)
        .setURL(dashboardUrl)
        .setEmoji("🌐")
    );

    return interaction.reply({ embeds: [embed], components: [row] });
  }
};
