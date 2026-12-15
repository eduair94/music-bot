import { AutocompleteInteraction, ChatInputCommandInteraction, PermissionsBitField, SlashCommandBuilder } from "discord.js";
import { withTimeout } from "../services/growth/logic";
import { isShowId, podcastDirectory, showChoiceName } from "../services/podcasts/directory";
import { episodeChoiceName, episodesMatching, isEpisodeKey } from "../services/podcasts/feed";
import { MAX_MORE_EPISODES, podcastQuery } from "../services/sourceQueries";
import { truncate } from "../utils/format";
import { i18n } from "../utils/i18n";
import { runPlay } from "../utils/playFlow";

/** Discord drops autocomplete answers after 3 s; a slower lookup goes on and is cached for the next keystroke. */
const AUTOCOMPLETE_MS = 2300;
/**
 * Shows are searched once this many characters are typed: iTunes allows
 * about 20 calls a minute, and every keystroke of one or two letters would
 * spend them.
 */
const MIN_SEARCH_CHARS = 3;
/** The `episode:` value for "the latest one" (also what is offered before the feed is read). */
const LATEST_EPISODE = "latest";

/**
 * Autocomplete: shows from the iTunes podcast directory (value: the show's
 * id), then that show's episodes from its feed (value: the episode's key).
 */
async function autocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value ?? "").trim();

  if (focused.name === "episode") {
    const show = interaction.options.getString("show")?.trim();
    if (!show) return interaction.respond([{ name: i18n.__("podcasts.pickShowFirst"), value: LATEST_EPISODE }]);
    const searchable = isShowId(show) || show.length >= MIN_SEARCH_CHARS;
    const feed = searchable ? await withTimeout(podcastDirectory.episodes(show), AUTOCOMPLETE_MS, null) : null;
    const choices = episodesMatching(feed?.episodes ?? [], typed, 25).map((episode) => ({ name: episodeChoiceName(episode), value: episode.key }));
    // The feed is still loading (or unreadable): the latest episode can still be asked for.
    return interaction.respond(choices.length || typed ? choices : [{ name: `🎙️ ${i18n.__("podcasts.latest")}`, value: LATEST_EPISODE }]);
  }

  if (!typed || isShowId(typed)) return interaction.respond([]);
  const shows = typed.length >= MIN_SEARCH_CHARS ? await withTimeout(podcastDirectory.searchShows(typed, 25), AUTOCOMPLETE_MS, []) : [];
  const choices = shows.map((show) => ({ name: showChoiceName(show), value: show.id }));
  // Too short, or nothing back in time: the words themselves, searched when the command runs.
  return interaction.respond(choices.length ? choices : [{ name: truncate(`🔍 ${typed}`, 100), value: truncate(typed, 100) }]);
}

/**
 * /podcast: a podcast's latest episode, or the one picked, from the show's
 * own RSS feed (found through the iTunes directory), played through the same
 * pipeline as /play; `more:` queues the episodes that follow it.
 */
export default {
  data: new SlashCommandBuilder()
    .setName("podcast")
    .setDescription(i18n.__("podcasts.description"))
    .addStringOption((option) =>
      option.setName("show").setDescription(i18n.__("podcasts.optionShow")).setRequired(true).setAutocomplete(true).setMaxLength(100)
    )
    .addStringOption((option) => option.setName("episode").setDescription(i18n.__("podcasts.optionEpisode")).setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((option) =>
      option.setName("more").setDescription(i18n.__("podcasts.optionMore")).setMinValue(1).setMaxValue(MAX_MORE_EPISODES)
    ),
  cooldown: 3,
  category: "music",
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  autocomplete,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const show = interaction.options.getString("show", true).trim();
    const picked = interaction.options.getString("episode")?.trim();
    const episode = picked && picked !== LATEST_EPISODE ? picked : undefined;
    // Name the request by the member's own words; a picked show or episode is an id.
    const label = episode && !isEpisodeKey(episode) ? episode : isShowId(show) ? i18n.__("podcasts.picked") : show;
    return runPlay({
      interaction,
      query: podcastQuery({ show, episode, more: interaction.options.getInteger("more") ?? 0 }),
      label,
      hint: `-# 💡 ${i18n.__("podcasts.noResultsHint")}`
    });
  }
};
