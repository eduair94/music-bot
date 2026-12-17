import { type AutocompleteInteraction, type ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { claudeCredits } from "../../../services/ai/claudeCredits";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { allCharacters, characterChoices, findCharacter } from "../services/catalog";
import { MESSAGE_MAX } from "../services/logic";
import { runTalk } from "../services/talk";
import { described } from "../services/ui";

/**
 * /talk <character> <message> — say something to an AI character in this
 * channel; it answers in its own voice, remembering the last few messages
 * (services/talk.ts). Members keep talking with the Reply button under the
 * answer.
 */
const talk: Command = {
  data: new SlashCommandBuilder()
    .setName("talk")
    .setDescription(i18n.__("characters.talk.description"))
    .setDescriptionLocalizations(descriptionLocalizations("characters.talk.description") ?? null)
    .addStringOption((opt) => described(opt.setName("character"), "characters.talk.characterOption").setRequired(true).setAutocomplete(true))
    .addStringOption((opt) => described(opt.setName("message"), "characters.talk.messageOption").setRequired(true).setMaxLength(MESSAGE_MAX)),
  cooldown: 4,
  category: "ai",
  /** Hidden until a Claude key is configured. */
  isAvailable: () => claudeCredits().configured,

  async autocomplete(interaction: AutocompleteInteraction) {
    if (!interaction.inCachedGuild()) return interaction.respond([]);
    const characters = await allCharacters(interaction.guildId);
    return interaction.respond(characterChoices(characters, interaction.options.getFocused()));
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const character = await findCharacter(interaction.guildId, interaction.options.getString("character", true));
    if (!character) return interaction.reply({ content: `❓ ${i18n.__("characters.notFound")}`, flags: MessageFlags.Ephemeral });
    return runTalk(interaction, character, interaction.options.getString("message", true));
  }
};

export default talk;
