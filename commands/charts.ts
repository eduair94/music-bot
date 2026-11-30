import { AutocompleteInteraction, ChatInputCommandInteraction, MessageFlags, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import {
  CHART_MARKETS,
  ChartKind,
  chartUrl,
  DEFAULT_CHART_SIZE,
  flagOf,
  MAX_CHART_SIZE,
  marketByCode,
  marketForLocale,
  marketName,
  searchMarkets
} from "../services/charts";
import { truncate } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { runPlay } from "../utils/playFlow";

/**
 * Country suggestions: with an empty box, the member's own market (from their
 * Discord language) and Global first; otherwise markets whose code or name
 * (English or theirs) matches what they typed.
 */
async function autocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused().trim();
  const locale = interaction.locale;
  let markets = searchMarkets(focused, locale);
  if (!focused) {
    const mine = marketForLocale(locale) ?? marketForLocale(interaction.guildLocale);
    const first = [mine, marketByCode("global")].filter((m, i, all) => m && all.indexOf(m) === i);
    markets = [...first, ...CHART_MARKETS.filter((m) => !first.includes(m))].filter(Boolean) as typeof markets;
  }
  return interaction.respond(
    markets.slice(0, 25).map((m) => ({ name: truncate(`${flagOf(m.code)} ${marketName(m, locale)}`, 100), value: m.code }))
  );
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
    const market = typed
      ? marketByCode(typed) ?? searchMarkets(typed, interaction.locale, 1)[0] ?? null
      : marketForLocale(interaction.locale) ?? marketForLocale(interaction.guildLocale) ?? marketByCode("global");
    if (!market) {
      return interaction.reply({ content: `🌍 ${i18n.__mf("charts.unknownCountry", { country: truncate(typed ?? "", 60) })}`, flags: MessageFlags.Ephemeral });
    }
    const kind = (interaction.options.getString("chart") ?? "top") as ChartKind;
    const songs = interaction.options.getInteger("songs") ?? DEFAULT_CHART_SIZE;
    return runPlay({ interaction, query: chartUrl(market.code, kind, songs) });
  }
};
