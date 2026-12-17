import { type ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { moderate } from "../services/actions";
import { REASON_MAX } from "../services/caseLogic";
import { MAX_TEMP_BAN_MS } from "../services/durationLogic";
import { choice, described, readDuration, readReason } from "../services/options";

/** Message-history windows Discord can delete on a ban (at most 7 days). */
const DELETE_WINDOWS = [
  ["none", 0],
  ["hour", 3600],
  ["sixHours", 6 * 3600],
  ["twelveHours", 12 * 3600],
  ["day", 86400],
  ["threeDays", 3 * 86400],
  ["week", 7 * 86400]
] as const;

/**
 * /ban <user> [reason] [delete_messages] [duration] — bans a member, or
 * someone who already left (by picking them or pasting their ID). With a
 * duration it is a temporary ban: services/tempBans.ts lifts it when due,
 * also after a restart.
 */
const ban: Command = {
  data: described(new SlashCommandBuilder().setName("ban"), "moderation.ban.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) => described(option.setName("user"), "moderation.ban.optionUser").setRequired(true))
    .addStringOption((option) => described(option.setName("reason"), "moderation.ban.optionReason").setMaxLength(REASON_MAX))
    .addIntegerOption((option) =>
      described(option.setName("delete_messages"), "moderation.ban.optionDeleteMessages").addChoices(
        ...DELETE_WINDOWS.map(([key, seconds]) => choice(`moderation.ban.delete.${key}`, seconds))
      )
    )
    .addStringOption((option) => described(option.setName("duration"), "moderation.ban.optionDuration").setMaxLength(40)),
  category: "moderation",
  cooldown: 3,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const durationMs = await readDuration(interaction, "duration", MAX_TEMP_BAN_MS);
    if (durationMs === undefined) return;
    return moderate(interaction, {
      action: "ban",
      user: interaction.options.getUser("user", true),
      member: interaction.options.getMember("user"),
      reason: readReason(interaction),
      durationMs,
      deleteMessageSeconds: interaction.options.getInteger("delete_messages") ?? 0
    });
  }
};

export default ban;
