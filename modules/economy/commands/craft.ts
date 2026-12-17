import { type AutocompleteInteraction, type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { recipeItems } from "../services/autocomplete";
import { MAX_CRAFT_TIMES, runCraft } from "../services/crafting";
import { described } from "../services/described";

/** /craft [item] [amount]: the recipe book, or make tools and supplies from catches. */
export default {
  data: described(new SlashCommandBuilder().setName("craft"), "economy.cmd.craft")
    .addStringOption((o) => described(o.setName("item"), "economy.option.recipe").setAutocomplete(true))
    .addIntegerOption((o) => described(o.setName("amount"), "economy.option.craftAmount").setMinValue(1).setMaxValue(MAX_CRAFT_TIMES)),
  cooldown: 2,
  category: "economy",
  autocomplete: (interaction: AutocompleteInteraction) => recipeItems(interaction, String(interaction.options.getFocused())),
  execute: (interaction: ChatInputCommandInteraction<"cached">) =>
    runCraft(interaction, interaction.options.getString("item"), interaction.options.getInteger("amount") ?? 1)
} satisfies Command;
