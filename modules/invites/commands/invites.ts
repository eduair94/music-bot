import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { resetCommand, topCommand, trackingCommand, viewCommand } from "../services/invites";

const loc = (key: string) => descriptionLocalizations(key) ?? {};

/**
 * /invites view [member], top: everyone. /invites tracking <enabled>, reset [member]:
 * Manage Server, checked when run (subcommands can't have their own default
 * permissions). Counts invite uses, not joins: services/invites.ts.
 */
const invites: Command = {
  data: new SlashCommandBuilder()
    .setName("invites")
    .setDescription(i18n.__("invites.description"))
    .setDescriptionLocalizations(loc("invites.description"))
    .addSubcommand((sub) =>
      sub
        .setName("view")
        .setDescription(i18n.__("invites.viewDescription"))
        .setDescriptionLocalizations(loc("invites.viewDescription"))
        .addUserOption((o) =>
          o.setName("member").setDescription(i18n.__("invites.option.member")).setDescriptionLocalizations(loc("invites.option.member"))
        )
    )
    .addSubcommand((sub) =>
      sub.setName("top").setDescription(i18n.__("invites.topDescription")).setDescriptionLocalizations(loc("invites.topDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("tracking")
        .setDescription(i18n.__("invites.trackingDescription"))
        .setDescriptionLocalizations(loc("invites.trackingDescription"))
        .addBooleanOption((o) =>
          o
            .setName("enabled")
            .setDescription(i18n.__("invites.option.enabled"))
            .setDescriptionLocalizations(loc("invites.option.enabled"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("reset")
        .setDescription(i18n.__("invites.resetDescription"))
        .setDescriptionLocalizations(loc("invites.resetDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("invites.option.resetMember"))
            .setDescriptionLocalizations(loc("invites.option.resetMember"))
        )
    ),
  cooldown: 3,
  category: "community",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    switch (interaction.options.getSubcommand()) {
      case "top":
        return topCommand(interaction);
      case "tracking":
        return trackingCommand(interaction);
      case "reset":
        return resetCommand(interaction);
      default:
        return viewCommand(interaction);
    }
  }
};

export default invites;
