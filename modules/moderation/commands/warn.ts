import { type ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { moderate } from "../services/actions";
import { REASON_MAX } from "../services/caseLogic";
import { described, readReason } from "../services/options";

/**
 * /warn <user> [reason] — a warning case. Warnings add up; the server's
 * escalation rules (/mod config, default 3 → 1 h timeout, 5 → kick) act on
 * their own when a member reaches a count. /mod case <n> void takes one back.
 */
const warn: Command = {
  data: described(new SlashCommandBuilder().setName("warn"), "moderation.warn.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) => described(option.setName("user"), "moderation.warn.optionUser").setRequired(true))
    .addStringOption((option) => described(option.setName("reason"), "moderation.warn.optionReason").setMaxLength(REASON_MAX)),
  category: "moderation",
  cooldown: 3,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    return moderate(interaction, {
      action: "warn",
      user: interaction.options.getUser("user", true),
      member: interaction.options.getMember("user"),
      reason: readReason(interaction)
    });
  }
};

export default warn;
