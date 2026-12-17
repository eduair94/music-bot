import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { runBlackjack } from "../services/blackjack";
import { MAX_BET, MIN_BET } from "../services/blackjackLogic";
import { described } from "../services/described";

/** /blackjack bet: one hand against the dealer with buttons (services/blackjack.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("blackjack"), "economy.cmd.blackjack").addIntegerOption((o) =>
    described(o.setName("bet"), "economy.option.bet").setRequired(true).setMinValue(MIN_BET).setMaxValue(MAX_BET)
  ),
  cooldown: 3,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runBlackjack(interaction, interaction.options.getInteger("bet", true))
} satisfies Command;
