import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { runActivity } from "../services/activity";
import { described } from "../services/described";

/** /mine: one roll of the mine loot table with the equipped tool (services/activity.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("mine"), "economy.cmd.mine"),
  cooldown: 2,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runActivity(interaction, "mine")
} satisfies Command;
