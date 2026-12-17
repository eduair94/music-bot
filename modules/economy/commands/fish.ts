import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { runActivity } from "../services/activity";
import { described } from "../services/described";

/** /fish: one roll of the fish loot table with the equipped tool (services/activity.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("fish"), "economy.cmd.fish"),
  cooldown: 2,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runActivity(interaction, "fish")
} satisfies Command;
