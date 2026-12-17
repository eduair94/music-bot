import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { runActivity } from "../services/activity";
import { described } from "../services/described";

/** /hunt: one roll of the hunt loot table with the equipped tool (services/activity.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("hunt"), "economy.cmd.hunt"),
  cooldown: 2,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runActivity(interaction, "hunt")
} satisfies Command;
