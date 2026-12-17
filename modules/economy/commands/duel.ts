import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { described } from "../services/described";
import { runDuel } from "../services/duel";
import { DUEL_MAX_STAKE, DUEL_MIN_STAKE } from "../services/duelLogic";

/** /duel user bet: a dice duel for coins, with the stakes held until it ends (services/duel.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("duel"), "economy.cmd.duel")
    .addUserOption((o) => described(o.setName("user"), "economy.option.opponent").setRequired(true))
    .addIntegerOption((o) => described(o.setName("bet"), "economy.option.stake").setRequired(true).setMinValue(DUEL_MIN_STAKE).setMaxValue(DUEL_MAX_STAKE)),
  cooldown: 5,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) =>
    runDuel(interaction, interaction.options.getUser("user", true), interaction.options.getInteger("bet", true))
} satisfies Command;
