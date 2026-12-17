import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { GAME_IDS, isGameId } from "../../../shared/activityGames";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { openGames } from "../services/launch";

/**
 * /game [which] — open Bypass's games Activity (music quiz, Higher or Lower,
 * Finish the lyric) for everyone in the channel; `which` opens straight on
 * that game. The /guess voice game stays its own command.
 */
const game: Command = {
  data: new SlashCommandBuilder()
    .setName("game")
    .setDescription(i18n.__("games.commandDescription"))
    .setDescriptionLocalizations(descriptionLocalizations("games.commandDescription") ?? null)
    .addStringOption((option) =>
      option
        .setName("which")
        .setDescription(i18n.__("games.optionWhich"))
        .setDescriptionLocalizations(descriptionLocalizations("games.optionWhich") ?? null)
        .addChoices(
          ...GAME_IDS.map((id) => ({
            name: i18n.__(`games.name.${id}`),
            name_localizations: descriptionLocalizations(`games.name.${id}`),
            value: id
          }))
        )
    ),
  category: "other",
  cooldown: 5,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const which = interaction.options.getString("which");
    return openGames(interaction, isGameId(which) ? which : null);
  }
};

export default game;
