import { AutocompleteInteraction, ChannelType, ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { MAX_CLOSE_REASON, MAX_NAME_LENGTH, MAX_OPEN_LIMIT, MAX_REASON_DESCRIPTION, MAX_REASON_LABEL } from "../services/ticketRules";
import {
  addMember,
  autocomplete,
  claimTicket,
  closeTicket,
  openTicket,
  panelCommand,
  reasonCommand,
  renameTicket,
  reopenTicket,
  setupCommand,
  ticketHere
} from "../services/tickets";

const loc = (key: string) => descriptionLocalizations(key) ?? {};

/**
 * /ticket open [reason] — open a private ticket (also from the panel).
 * In a ticket: close [reason], reopen, claim, add <member>, remove <member>, rename <name>.
 * Staff setup (Manage Server, checked at run time since members use the
 * command too): setup, panel, reason. services/tickets.ts does the work.
 */
const ticket: Command = {
  data: new SlashCommandBuilder()
    .setName("ticket")
    .setDescription(i18n.__("tickets.description"))
    .setDescriptionLocalizations(loc("tickets.description"))
    .addSubcommand((sub) =>
      sub
        .setName("open")
        .setDescription(i18n.__("tickets.openDescription"))
        .setDescriptionLocalizations(loc("tickets.openDescription"))
        .addStringOption((o) =>
          o
            .setName("reason")
            .setDescription(i18n.__("tickets.option.reason"))
            .setDescriptionLocalizations(loc("tickets.option.reason"))
            .setMaxLength(MAX_REASON_LABEL)
            .setAutocomplete(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("close")
        .setDescription(i18n.__("tickets.closeDescription"))
        .setDescriptionLocalizations(loc("tickets.closeDescription"))
        .addStringOption((o) =>
          o
            .setName("reason")
            .setDescription(i18n.__("tickets.option.closeReason"))
            .setDescriptionLocalizations(loc("tickets.option.closeReason"))
            .setMaxLength(MAX_CLOSE_REASON)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("reopen")
        .setDescription(i18n.__("tickets.reopenDescription"))
        .setDescriptionLocalizations(loc("tickets.reopenDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("claim")
        .setDescription(i18n.__("tickets.claimDescription"))
        .setDescriptionLocalizations(loc("tickets.claimDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("add")
        .setDescription(i18n.__("tickets.addDescription"))
        .setDescriptionLocalizations(loc("tickets.addDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("tickets.option.addMember"))
            .setDescriptionLocalizations(loc("tickets.option.addMember"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("remove")
        .setDescription(i18n.__("tickets.removeDescription"))
        .setDescriptionLocalizations(loc("tickets.removeDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("tickets.option.removeMember"))
            .setDescriptionLocalizations(loc("tickets.option.removeMember"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("rename")
        .setDescription(i18n.__("tickets.renameDescription"))
        .setDescriptionLocalizations(loc("tickets.renameDescription"))
        .addStringOption((o) =>
          o
            .setName("name")
            .setDescription(i18n.__("tickets.option.name"))
            .setDescriptionLocalizations(loc("tickets.option.name"))
            .setMaxLength(MAX_NAME_LENGTH)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("setup")
        .setDescription(i18n.__("tickets.setupDescription"))
        .setDescriptionLocalizations(loc("tickets.setupDescription"))
        .addRoleOption((o) =>
          o
            .setName("staff_role")
            .setDescription(i18n.__("tickets.option.staffRole"))
            .setDescriptionLocalizations(loc("tickets.option.staffRole"))
            .setRequired(true)
        )
        .addChannelOption((o) =>
          o
            .setName("log_channel")
            .setDescription(i18n.__("tickets.option.logChannel"))
            .setDescriptionLocalizations(loc("tickets.option.logChannel"))
            .addChannelTypes(ChannelType.GuildText)
        )
        .addStringOption((o) =>
          o
            .setName("mode")
            .setDescription(i18n.__("tickets.option.mode"))
            .setDescriptionLocalizations(loc("tickets.option.mode"))
            .addChoices(
              ...(["thread", "channel"] as const).map((mode) => ({
                name: i18n.__(`tickets.mode.${mode}`),
                name_localizations: descriptionLocalizations(`tickets.mode.${mode}`),
                value: mode
              }))
            )
        )
        .addChannelOption((o) =>
          o
            .setName("category")
            .setDescription(i18n.__("tickets.option.category"))
            .setDescriptionLocalizations(loc("tickets.option.category"))
            .addChannelTypes(ChannelType.GuildCategory)
        )
        .addIntegerOption((o) =>
          o
            .setName("max_open")
            .setDescription(i18n.__("tickets.option.maxOpen"))
            .setDescriptionLocalizations(loc("tickets.option.maxOpen"))
            .setMinValue(1)
            .setMaxValue(MAX_OPEN_LIMIT)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("panel")
        .setDescription(i18n.__("tickets.panelDescription"))
        .setDescriptionLocalizations(loc("tickets.panelDescription"))
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription(i18n.__("tickets.option.panelChannel"))
            .setDescriptionLocalizations(loc("tickets.option.panelChannel"))
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true)
        )
        .addStringOption((o) =>
          o
            .setName("title")
            .setDescription(i18n.__("tickets.option.panelTitle"))
            .setDescriptionLocalizations(loc("tickets.option.panelTitle"))
            .setMaxLength(100)
        )
        .addStringOption((o) =>
          o
            .setName("message")
            .setDescription(i18n.__("tickets.option.panelMessage"))
            .setDescriptionLocalizations(loc("tickets.option.panelMessage"))
            .setMaxLength(1000)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("reason")
        .setDescription(i18n.__("tickets.reasonDescription"))
        .setDescriptionLocalizations(loc("tickets.reasonDescription"))
        .addStringOption((o) =>
          o
            .setName("action")
            .setDescription(i18n.__("tickets.option.reasonAction"))
            .setDescriptionLocalizations(loc("tickets.option.reasonAction"))
            .setRequired(true)
            .addChoices(
              ...(["add", "remove"] as const).map((action) => ({
                name: i18n.__(`tickets.reasonAction.${action}`),
                name_localizations: descriptionLocalizations(`tickets.reasonAction.${action}`),
                value: action
              }))
            )
        )
        .addStringOption((o) =>
          o
            .setName("label")
            .setDescription(i18n.__("tickets.option.reasonLabel"))
            .setDescriptionLocalizations(loc("tickets.option.reasonLabel"))
            .setMaxLength(MAX_REASON_LABEL)
            .setRequired(true)
            .setAutocomplete(true)
        )
        .addStringOption((o) =>
          o
            .setName("description")
            .setDescription(i18n.__("tickets.option.reasonDescription"))
            .setDescriptionLocalizations(loc("tickets.option.reasonDescription"))
            .setMaxLength(MAX_REASON_DESCRIPTION)
        )
    ),
  cooldown: 3,
  category: "community",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const sub = interaction.options.getSubcommand();
    switch (sub) {
      case "open":
        return openTicket(interaction, interaction.options.getString("reason")?.trim() || null);
      case "setup":
        return setupCommand(interaction);
      case "panel":
        return panelCommand(interaction);
      case "reason":
        return reasonCommand(interaction);
    }
    // Everything else acts on the ticket this channel is.
    const here = await ticketHere(interaction);
    if (!here) return;
    switch (sub) {
      case "close":
        return closeTicket(interaction, here, interaction.options.getString("reason"));
      case "reopen":
        return reopenTicket(interaction, here);
      case "claim":
        return claimTicket(interaction, here);
      case "add":
        return addMember(interaction, here, false);
      case "remove":
        return addMember(interaction, here, true);
      case "rename":
        return renameTicket(interaction, here);
    }
  },

  autocomplete(interaction: AutocompleteInteraction) {
    return autocomplete(interaction);
  }
};

export default ticket;
