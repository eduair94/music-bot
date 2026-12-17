import { AutocompleteInteraction, ChatInputCommandInteraction, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { withTimeout } from "../services/growth/logic";
import { isSourceQuery, sourceProtocolOf, STATION_PROTOCOL, stationQuery } from "../services/sourceQueries";
import { radioBrowser, stationChoiceName } from "../services/stations/radioBrowser";
import { truncate } from "../utils/format";
import { i18n } from "../utils/i18n";
import { runPlay } from "../utils/playFlow";

/** Discord drops autocomplete answers after 3 s; a slower lookup goes on and is cached for the next keystroke. */
const AUTOCOMPLETE_MS = 2300;

type Choice = { name: string; value: string };

/** "Jazz · 1,204 stations" for the country, state and genre filters. */
function filterChoices(options: { name: string; value: string; stations: number }[]): Choice[] {
  return options.slice(0, 25).map((option) => ({
    name: truncate(i18n.__mf("stations.filterChoice", { name: option.name, count: option.stations }), 100),
    value: truncate(option.value, 100)
  }));
}

/** The country, state and genre picked so far (a station list and a random pick keep within them). */
function filtersOf(interaction: AutocompleteInteraction | ChatInputCommandInteraction) {
  return {
    country: interaction.options.getString("country") ?? undefined,
    state: interaction.options.getString("state") ?? undefined,
    tag: interaction.options.getString("genre") ?? undefined
  };
}

/**
 * Autocomplete from radio-browser.info: stations by name (the most listened
 * first, within the country, state and genre picked so far), countries,
 * states (of the country picked) and genres. A station's value is its play
 * query, so picking one plays exactly it.
 */
async function autocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value ?? "").trim();

  if (focused.name === "country") {
    const countries = await withTimeout(radioBrowser.countries(typed), AUTOCOMPLETE_MS, []);
    return interaction.respond(filterChoices(countries.map((c) => ({ name: c.name, value: c.code || c.name, stations: c.stations }))));
  }
  if (focused.name === "genre") {
    const tags = await withTimeout(radioBrowser.tags(typed), AUTOCOMPLETE_MS, []);
    return interaction.respond(filterChoices(tags.map((t) => ({ name: t.name, value: t.name, stations: t.stations }))));
  }
  if (focused.name === "state") {
    // States of the country picked; a country typed by name is no ISO code, so it does not narrow the list.
    const country = interaction.options.getString("country")?.trim();
    const states = await withTimeout(radioBrowser.states(typed, country && /^[a-z]{2}$/i.test(country) ? country : undefined), AUTOCOMPLETE_MS, []);
    return interaction.respond(filterChoices(states.map((s) => ({ name: `${s.name} (${s.countryCode})`, value: s.name, stations: s.stations }))));
  }

  // A station picked a moment ago: nothing to look up.
  if (isSourceQuery(typed)) return interaction.respond([]);
  const stations = await withTimeout(radioBrowser.search({ name: typed || undefined, ...filtersOf(interaction) }, 24), AUTOCOMPLETE_MS, []);
  const choices: Choice[] = stations.map((station) => ({ name: stationChoiceName(station), value: stationQuery({ id: station.id }) }));
  // The typed words too, so a plain search is one Enter away (and works when the directory is slow).
  if (typed) choices.unshift({ name: truncate(`🔍 ${i18n.__mf("stations.searchFor", { text: typed })}`, 100), value: truncate(typed, 100) });
  return interaction.respond(choices.slice(0, 25));
}

/**
 * /station: an internet radio station from radio-browser.info, played live
 * through the same pipeline as /play. Its own command rather than an option
 * of /radio, whose `station:` already names the 18 AI genre radios. With no
 * name it plays a random station (within the country, state and genre set).
 */
export default {
  data: new SlashCommandBuilder()
    .setName("station")
    .setDescription(i18n.__("stations.description"))
    .addStringOption((option) =>
      option.setName("name").setDescription(i18n.__("stations.optionName")).setAutocomplete(true).setMaxLength(100)
    )
    .addStringOption((option) => option.setName("country").setDescription(i18n.__("stations.optionCountry")).setAutocomplete(true).setMaxLength(100))
    .addStringOption((option) => option.setName("genre").setDescription(i18n.__("stations.optionGenre")).setAutocomplete(true).setMaxLength(100))
    .addStringOption((option) => option.setName("state").setDescription(i18n.__("stations.optionState")).setAutocomplete(true).setMaxLength(100)),
  cooldown: 3,
  category: "music",
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  autocomplete,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const name = interaction.options.getString("name")?.trim() ?? "";
    const picked = sourceProtocolOf(name) === STATION_PROTOCOL;
    const query = picked ? name : stationQuery({ name: name || undefined, ...filtersOf(interaction), random: !name });
    return runPlay({
      interaction,
      query,
      label: picked ? i18n.__("stations.picked") : name || i18n.__("stations.random"),
      hint: `-# 💡 ${i18n.__("stations.noResultsHint")}`
    });
  }
};
