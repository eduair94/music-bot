import {
  type AutocompleteInteraction,
  ChannelType,
  type ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder
} from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { noteRefusal } from "../../../services/telemetry/events";
import { i18n } from "../../../utils/i18n";
import { moderate } from "../services/actions";
import { parseCaseNumber, REASON_MAX } from "../services/caseLogic";
import { MAX_LOCKDOWN_MS } from "../services/durationLogic";
import { runLockdown } from "../services/lockdown";
import { LOCKDOWN_TARGETS, type LockdownTarget } from "../services/lockdownLogic";
import { choice, described, readDuration, readReason } from "../services/options";
import { configure, showCases, showOrEditCase } from "../services/records";
import { banChoices, resolveBannedUser } from "../services/unbanLookup";

/** A lockdown without a duration holds this long. */
const DEFAULT_LOCKDOWN_MS = 60 * 60 * 1000;

/**
 * /mod — the moderation commands people use less often, as subcommands of
 * one command to save the global command budget (/ban, /kick, /timeout and
 * /warn stay top-level, the names people type in every bot):
 *   unban <user> [reason]           untimeout <user> [reason]
 *   note <user> <text>              cases [user]
 *   case <number> [reason] [void]   lockdown <on|off> [duration] [pause] [reason]
 *   config [log_channel] [log_off] [dm_members] [escalation]
 * Each subcommand checks its own permission (Ban Members for unban, Manage
 * Server for lockdown and config); the command's default is Timeout Members.
 */
const mod: Command = {
  data: described(new SlashCommandBuilder().setName("mod"), "moderation.mod.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((sub) =>
      described(sub.setName("unban"), "moderation.mod.unban.description")
        .addStringOption((option) =>
          described(option.setName("user"), "moderation.mod.unban.optionUser").setRequired(true).setAutocomplete(true).setMaxLength(100)
        )
        .addStringOption((option) => described(option.setName("reason"), "moderation.mod.unban.optionReason").setMaxLength(REASON_MAX))
    )
    .addSubcommand((sub) =>
      described(sub.setName("untimeout"), "moderation.mod.untimeout.description")
        .addUserOption((option) => described(option.setName("user"), "moderation.mod.untimeout.optionUser").setRequired(true))
        .addStringOption((option) => described(option.setName("reason"), "moderation.mod.untimeout.optionReason").setMaxLength(REASON_MAX))
    )
    .addSubcommand((sub) =>
      described(sub.setName("note"), "moderation.mod.note.description")
        .addUserOption((option) => described(option.setName("user"), "moderation.mod.note.optionUser").setRequired(true))
        .addStringOption((option) => described(option.setName("text"), "moderation.mod.note.optionText").setRequired(true).setMaxLength(REASON_MAX))
    )
    .addSubcommand((sub) =>
      described(sub.setName("cases"), "moderation.mod.cases.description").addUserOption((option) =>
        described(option.setName("user"), "moderation.mod.cases.optionUser")
      )
    )
    .addSubcommand((sub) =>
      described(sub.setName("case"), "moderation.mod.case.description")
        .addIntegerOption((option) => described(option.setName("number"), "moderation.mod.case.optionNumber").setRequired(true).setMinValue(1))
        .addStringOption((option) => described(option.setName("reason"), "moderation.mod.case.optionReason").setMaxLength(REASON_MAX))
        .addBooleanOption((option) => described(option.setName("void"), "moderation.mod.case.optionVoid"))
    )
    .addSubcommand((sub) =>
      described(sub.setName("lockdown"), "moderation.mod.lockdown.description")
        .addStringOption((option) =>
          described(option.setName("state"), "moderation.mod.lockdown.optionState")
            .setRequired(true)
            .addChoices(choice("moderation.mod.lockdown.state.on", "on"), choice("moderation.mod.lockdown.state.off", "off"))
        )
        .addStringOption((option) => described(option.setName("duration"), "moderation.mod.lockdown.optionDuration").setMaxLength(40))
        .addStringOption((option) =>
          described(option.setName("pause"), "moderation.mod.lockdown.optionPause").addChoices(
            ...LOCKDOWN_TARGETS.map((target) => choice(`moderation.mod.lockdown.pause.${target}`, target))
          )
        )
        .addStringOption((option) => described(option.setName("reason"), "moderation.mod.lockdown.optionReason").setMaxLength(REASON_MAX))
    )
    .addSubcommand((sub) =>
      described(sub.setName("config"), "moderation.mod.config.description")
        .addChannelOption((option) =>
          described(option.setName("log_channel"), "moderation.mod.config.optionLogChannel").addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement
          )
        )
        .addBooleanOption((option) => described(option.setName("log_off"), "moderation.mod.config.optionLogOff"))
        .addBooleanOption((option) => described(option.setName("dm_members"), "moderation.mod.config.optionDm"))
        .addStringOption((option) => described(option.setName("escalation"), "moderation.mod.config.optionEscalation").setMaxLength(200))
    ),
  category: "moderation",
  cooldown: 3,

  /** /mod unban user: the server's bans matching what was typed. */
  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "user" || !interaction.inCachedGuild()) return interaction.respond([]);
    return interaction.respond(await banChoices(interaction.guild, String(focused.value ?? "")));
  },

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    switch (interaction.options.getSubcommand()) {
      case "unban": {
        const user = await resolveBannedUser(interaction.guild, interaction.options.getString("user", true));
        if (!user) {
          noteRefusal(interaction, "moderation:noUser");
          return interaction.reply({ content: `❌ ${i18n.__("moderation.refuse.noUser")}`, flags: MessageFlags.Ephemeral });
        }
        return moderate(interaction, { action: "unban", user, member: null, reason: readReason(interaction) });
      }
      case "untimeout":
        return moderate(interaction, {
          action: "untimeout",
          user: interaction.options.getUser("user", true),
          member: interaction.options.getMember("user"),
          reason: readReason(interaction)
        });
      case "note":
        return moderate(interaction, {
          action: "note",
          user: interaction.options.getUser("user", true),
          member: interaction.options.getMember("user"),
          reason: readReason(interaction, "text")
        });
      case "cases":
        return showCases(interaction, interaction.options.getUser("user"));
      case "case":
        return showOrEditCase(interaction, {
          number: parseCaseNumber(interaction.options.getInteger("number", true)) ?? 0,
          reason: readReason(interaction),
          voidWarning: interaction.options.getBoolean("void") ?? false
        });
      case "lockdown": {
        const on = interaction.options.getString("state", true) === "on";
        const durationMs = on ? await readDuration(interaction, "duration", MAX_LOCKDOWN_MS, DEFAULT_LOCKDOWN_MS) : DEFAULT_LOCKDOWN_MS;
        if (durationMs === undefined || durationMs === null) return;
        const pause = interaction.options.getString("pause");
        const target: LockdownTarget = LOCKDOWN_TARGETS.includes(pause as LockdownTarget) ? (pause as LockdownTarget) : "both";
        return runLockdown(interaction, { on, target, durationMs, reason: readReason(interaction) });
      }
      case "config":
        return configure(interaction, {
          logChannel: interaction.options.getChannel("log_channel"),
          logOff: interaction.options.getBoolean("log_off"),
          dmMembers: interaction.options.getBoolean("dm_members"),
          escalation: interaction.options.getString("escalation")
        });
      default:
        return undefined;
    }
  }
};

export default mod;
