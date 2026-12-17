import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { described } from "../services/described";
import { runDaily } from "../services/profile";

/** /daily: today's coins, more for every day in a row (services/wallet.ts). */
export default {
  data: described(new SlashCommandBuilder().setName("daily"), "economy.cmd.daily"),
  cooldown: 3,
  category: "economy",
  execute: (interaction: ChatInputCommandInteraction<"cached">) => runDaily(interaction)
} satisfies Command;
