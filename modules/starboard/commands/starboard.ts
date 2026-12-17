import { ChannelType, ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { disableCommand, ignoreCommand, settingsCommand, setupCommand } from "../services/starboard";
import { MAX_THRESHOLD, MIN_THRESHOLD } from "../services/starboardLogic";

const loc = (key: string) => descriptionLocalizations(key) ?? {};

/** Channels whose stars can be ignored: text, announcements, forums (their posts), voice chats, threads. */
const IGNORABLE = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.PublicThread
] as const;

/**
 * /starboard setup <channel> [emoji] [threshold] [self_star] [nsfw] [remove_below]
 * /starboard ignore <channel>, unignore <channel>, settings, disable.
 * Staff only (Manage Server by default). The board itself: services/starboard.ts.
 */
const starboard: Command = {
  data: new SlashCommandBuilder()
    .setName("starboard")
    .setDescription(i18n.__("starboard.description"))
    .setDescriptionLocalizations(loc("starboard.description"))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName("setup")
        .setDescription(i18n.__("starboard.setupDescription"))
        .setDescriptionLocalizations(loc("starboard.setupDescription"))
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription(i18n.__("starboard.option.channel"))
            .setDescriptionLocalizations(loc("starboard.option.channel"))
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
        .addStringOption((o) =>
          o
            .setName("emoji")
            .setDescription(i18n.__("starboard.option.emoji"))
            .setDescriptionLocalizations(loc("starboard.option.emoji"))
            .setMaxLength(80)
        )
        .addIntegerOption((o) =>
          o
            .setName("threshold")
            .setDescription(i18n.__("starboard.option.threshold"))
            .setDescriptionLocalizations(loc("starboard.option.threshold"))
            .setMinValue(MIN_THRESHOLD)
            .setMaxValue(MAX_THRESHOLD)
        )
        .addBooleanOption((o) =>
          o
            .setName("self_star")
            .setDescription(i18n.__("starboard.option.selfStar"))
            .setDescriptionLocalizations(loc("starboard.option.selfStar"))
        )
        .addBooleanOption((o) =>
          o
            .setName("nsfw")
            .setDescription(i18n.__("starboard.option.nsfw"))
            .setDescriptionLocalizations(loc("starboard.option.nsfw"))
        )
        .addBooleanOption((o) =>
          o
            .setName("remove_below")
            .setDescription(i18n.__("starboard.option.removeBelow"))
            .setDescriptionLocalizations(loc("starboard.option.removeBelow"))
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("ignore")
        .setDescription(i18n.__("starboard.ignoreDescription"))
        .setDescriptionLocalizations(loc("starboard.ignoreDescription"))
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription(i18n.__("starboard.option.ignoreChannel"))
            .setDescriptionLocalizations(loc("starboard.option.ignoreChannel"))
            .addChannelTypes(...IGNORABLE)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("unignore")
        .setDescription(i18n.__("starboard.unignoreDescription"))
        .setDescriptionLocalizations(loc("starboard.unignoreDescription"))
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription(i18n.__("starboard.option.unignoreChannel"))
            .setDescriptionLocalizations(loc("starboard.option.unignoreChannel"))
            .addChannelTypes(...IGNORABLE)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("settings")
        .setDescription(i18n.__("starboard.settingsDescription"))
        .setDescriptionLocalizations(loc("starboard.settingsDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("disable")
        .setDescription(i18n.__("starboard.disableDescription"))
        .setDescriptionLocalizations(loc("starboard.disableDescription"))
    ),
  cooldown: 3,
  category: "community",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    switch (interaction.options.getSubcommand()) {
      case "ignore":
        return ignoreCommand(interaction, true);
      case "unignore":
        return ignoreCommand(interaction, false);
      case "settings":
        return settingsCommand(interaction);
      case "disable":
        return disableCommand(interaction);
      default:
        return setupCommand(interaction);
    }
  }
};

export default starboard;
