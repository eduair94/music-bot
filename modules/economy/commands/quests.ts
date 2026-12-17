import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { described } from "../services/described";
import { runQuests } from "../services/quests";

/** /quests: today's and this week's quests, with their rewards to claim. */
export default {
  data: described(new SlashCommandBuilder().setName("quests"), "economy.cmd.quests"),
  cooldown: 3,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runQuests(interaction)
} satisfies Command;
