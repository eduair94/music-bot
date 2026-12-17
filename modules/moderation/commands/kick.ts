import { type ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { moderate } from "../services/actions";
import { REASON_MAX } from "../services/caseLogic";
import { described, readReason } from "../services/options";

/** /kick <user> [reason] — removes a member; they can come back with an invite. */
const kick: Command = {
  data: described(new SlashCommandBuilder().setName("kick"), "moderation.kick.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((option) => described(option.setName("user"), "moderation.kick.optionUser").setRequired(true))
    .addStringOption((option) => described(option.setName("reason"), "moderation.kick.optionReason").setMaxLength(REASON_MAX)),
  category: "moderation",
  cooldown: 3,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    return moderate(interaction, {
      action: "kick",
      user: interaction.options.getUser("user", true),
      member: interaction.options.getMember("user"),
      reason: readReason(interaction)
    });
  }
};

export default kick;
