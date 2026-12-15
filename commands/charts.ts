import { AutocompleteInteraction, ChatInputCommandInteraction, MessageFlags, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { ChartKind, chartUrl, countryChoices, DEFAULT_CHART_SIZE, defaultMarket, MAX_CHART_SIZE, resolveMarket } from "../services/charts";
import { truncate } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { runPlay } from "../utils/playFlow";

/** Country suggestions (services/charts.ts countryChoices). */
async function autocomplete(interaction: AutocompleteInteraction) {
  return interaction.respond(countryChoices(interaction.options.getFocused(), interaction.locale, interaction.guildLocale));
}

/**
 * /charts [country] [chart] [songs] — play today's Spotify Top 50 (up to 100)
 * or Viral 50 of a country. The chart is a link on our Spotify API's site
 * (services/charts.ts), queued through the /play pipeline, so its songs are
 * matched on YouTube Music as they come up.
 */
export default {
  data: new SlashCommandBuilder()
    .setName("charts")
    .setDescription(i18n.__("charts.description"))
    .setDescriptionLocalizations(descriptionLocalizations("charts.description") ?? {})
    .addStringOption((option) =>
      option
        .setName("country")
        .setDescription(i18n.__("charts.optionCountry"))
        .setDescriptionLocalizations(descriptionLocalizations("charts.optionCountry") ?? {})
        .setAutocomplete(true)
    )
    .addStringOption((option) =>
      option
        .setName("chart")
        .setDescription(i18n.__("charts.optionChart"))
        .setDescriptionLocalizations(descriptionLocalizations("charts.optionChart") ?? {})
        .addChoices({ name: "Top 50", value: "top" }, { name: "Viral 50", value: "viral" })
    )
    .addIntegerOption((option) =>
      option
        .setName("songs")
        .setDescription(i18n.__("charts.optionSongs"))
        .setDescriptionLocalizations(descriptionLocalizations("charts.optionSongs") ?? {})
        .setMinValue(5)
        .setMaxValue(MAX_CHART_SIZE)
    ),
  cooldown: 3,
  category: "music",
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  autocomplete,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const typed = interaction.options.getString("country")?.trim();
    const market = typed ? resolveMarket(typed, interaction.locale) : defaultMarket(interaction.locale, interaction.guildLocale);
    if (!market) {
      return interaction.reply({ content: `🌍 ${i18n.__mf("charts.unknownCountry", { country: truncate(typed ?? "", 60) })}`, flags: MessageFlags.Ephemeral });
    }
    const kind = (interaction.options.getString("chart") ?? "top") as ChartKind;
    const songs = interaction.options.getInteger("songs") ?? DEFAULT_CHART_SIZE;
    return runPlay({ interaction, query: chartUrl(market.code, kind, songs) });
  }
};
