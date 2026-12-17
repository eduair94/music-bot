import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { described } from "../services/described";
import { runRob } from "../services/rob";

/** /rob user: try to take coins from a member's wallet (services/rob.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("rob"), "economy.cmd.rob").addUserOption((o) =>
    described(o.setName("user"), "economy.option.victim").setRequired(true)
  ),
  cooldown: 5,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) =>
    runRob(interaction, interaction.options.getUser("user", true), interaction.options.getMember("user") !== null)
} satisfies Command;
