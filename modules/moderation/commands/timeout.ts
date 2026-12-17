import { type ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { moderate } from "../services/actions";
import { REASON_MAX } from "../services/caseLogic";
import { MAX_TIMEOUT_MS } from "../services/durationLogic";
import { described, readDuration, readReason } from "../services/options";

/**
 * /timeout <user> <duration> [reason] — Discord's timeout: no messages,
 * reactions or voice until it ends (10m, 2h, 1d… up to 28 days). Discord
 * lifts it by itself; /mod untimeout ends it early.
 */
const timeout: Command = {
  data: described(new SlashCommandBuilder().setName("timeout"), "moderation.timeout.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) => described(option.setName("user"), "moderation.timeout.optionUser").setRequired(true))
    .addStringOption((option) => described(option.setName("duration"), "moderation.timeout.optionDuration").setRequired(true).setMaxLength(40))
    .addStringOption((option) => described(option.setName("reason"), "moderation.timeout.optionReason").setMaxLength(REASON_MAX)),
  category: "moderation",
  cooldown: 3,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const durationMs = await readDuration(interaction, "duration", MAX_TIMEOUT_MS);
    if (durationMs === undefined || durationMs === null) return;
    return moderate(interaction, {
      action: "timeout",
      user: interaction.options.getUser("user", true),
      member: interaction.options.getMember("user"),
      reason: readReason(interaction),
      durationMs
    });
  }
};

export default timeout;
