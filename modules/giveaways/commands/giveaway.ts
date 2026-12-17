import {
  AutocompleteInteraction,
  ChannelType,
  ChatInputCommandInteraction,
  GuildTextBasedChannel,
  PermissionFlagsBits,
  SlashCommandBuilder
} from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { MAX_ACCOUNT_AGE_DAYS, MAX_BOOSTER_BONUS, MAX_PRIZE_LENGTH, MAX_WINNERS, parseDuration } from "../services/giveawayLogic";
import { autocomplete, deleteCommand, endCommand, listCommand, rerollCommand, startGiveaway } from "../services/giveaways";

const loc = (key: string) => descriptionLocalizations(key) ?? {};

/**
 * /giveaway start <prize> <duration> [winners] [channel] [required_role] [account_age] [booster_entries]
 * /giveaway end <giveaway>, reroll <giveaway> [winners], delete <giveaway>, list.
 * Staff only (Manage Server by default; servers can change it under
 * Integrations). Members enter with the card's button (services/giveaways.ts).
 */
const giveaway: Command = {
  data: new SlashCommandBuilder()
    .setName("giveaway")
    .setDescription(i18n.__("giveaways.description"))
    .setDescriptionLocalizations(loc("giveaways.description"))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName("start")
        .setDescription(i18n.__("giveaways.startDescription"))
        .setDescriptionLocalizations(loc("giveaways.startDescription"))
        .addStringOption((o) =>
          o
            .setName("prize")
            .setDescription(i18n.__("giveaways.option.prize"))
            .setDescriptionLocalizations(loc("giveaways.option.prize"))
            .setMaxLength(MAX_PRIZE_LENGTH)
            .setRequired(true)
        )
        .addStringOption((o) =>
          o
            .setName("duration")
            .setDescription(i18n.__("giveaways.option.duration"))
            .setDescriptionLocalizations(loc("giveaways.option.duration"))
            .setMaxLength(40)
            .setRequired(true)
        )
        .addIntegerOption((o) =>
          o
            .setName("winners")
            .setDescription(i18n.__("giveaways.option.winners"))
            .setDescriptionLocalizations(loc("giveaways.option.winners"))
            .setMinValue(1)
            .setMaxValue(MAX_WINNERS)
        )
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription(i18n.__("giveaways.option.channel"))
            .setDescriptionLocalizations(loc("giveaways.option.channel"))
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread)
        )
        .addRoleOption((o) =>
          o
            .setName("required_role")
            .setDescription(i18n.__("giveaways.option.requiredRole"))
            .setDescriptionLocalizations(loc("giveaways.option.requiredRole"))
        )
        .addIntegerOption((o) =>
          o
            .setName("account_age")
            .setDescription(i18n.__("giveaways.option.accountAge"))
            .setDescriptionLocalizations(loc("giveaways.option.accountAge"))
            .setMinValue(1)
            .setMaxValue(MAX_ACCOUNT_AGE_DAYS)
        )
        .addIntegerOption((o) =>
          o
            .setName("booster_entries")
            .setDescription(i18n.__("giveaways.option.boosterEntries"))
            .setDescriptionLocalizations(loc("giveaways.option.boosterEntries"))
            .setMinValue(1)
            .setMaxValue(MAX_BOOSTER_BONUS)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("end")
        .setDescription(i18n.__("giveaways.endDescription"))
        .setDescriptionLocalizations(loc("giveaways.endDescription"))
        .addStringOption((o) =>
          o
            .setName("giveaway")
            .setDescription(i18n.__("giveaways.option.giveaway"))
            .setDescriptionLocalizations(loc("giveaways.option.giveaway"))
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("reroll")
        .setDescription(i18n.__("giveaways.rerollDescription"))
        .setDescriptionLocalizations(loc("giveaways.rerollDescription"))
        .addStringOption((o) =>
          o
            .setName("giveaway")
            .setDescription(i18n.__("giveaways.option.giveaway"))
            .setDescriptionLocalizations(loc("giveaways.option.giveaway"))
            .setAutocomplete(true)
            .setRequired(true)
        )
        .addIntegerOption((o) =>
          o
            .setName("winners")
            .setDescription(i18n.__("giveaways.option.rerollWinners"))
            .setDescriptionLocalizations(loc("giveaways.option.rerollWinners"))
            .setMinValue(1)
            .setMaxValue(MAX_WINNERS)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription(i18n.__("giveaways.deleteDescription"))
        .setDescriptionLocalizations(loc("giveaways.deleteDescription"))
        .addStringOption((o) =>
          o
            .setName("giveaway")
            .setDescription(i18n.__("giveaways.option.giveaway"))
            .setDescriptionLocalizations(loc("giveaways.option.giveaway"))
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("list")
        .setDescription(i18n.__("giveaways.listDescription"))
        .setDescriptionLocalizations(loc("giveaways.listDescription"))
    ),
  cooldown: 3,
  category: "community",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    switch (interaction.options.getSubcommand()) {
      case "end":
        return endCommand(interaction);
      case "reroll":
        return rerollCommand(interaction);
      case "delete":
        return deleteCommand(interaction);
      case "list":
        return listCommand(interaction);
      default:
        return start(interaction);
    }
  },

  autocomplete(interaction: AutocompleteInteraction) {
    return autocomplete(interaction);
  }
};

async function start(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const input = interaction.options.getString("duration", true);
  const durationMs = parseDuration(input);
  if (durationMs === null) return replyPrivately(interaction, `⏱️ ${i18n.__mf("giveaways.badDuration", { input: input.slice(0, 40) })}`);
  const channel = (interaction.options.getChannel("channel") ?? interaction.channel) as GuildTextBasedChannel | null;
  if (!channel || !channel.isTextBased()) return replyPrivately(interaction, `⚠️ ${i18n.__("giveaways.badChannel")}`);
  // @everyone as the required role means no requirement.
  const requiredRole = interaction.options.getRole("required_role");
  return startGiveaway(interaction, {
    prize: interaction.options.getString("prize", true).trim(),
    durationMs,
    winners: interaction.options.getInteger("winners") ?? 1,
    channel,
    requiredRoleId: requiredRole && requiredRole.id !== interaction.guildId ? requiredRole.id : null,
    minAccountAgeDays: interaction.options.getInteger("account_age") ?? 0,
    boosterBonus: interaction.options.getInteger("booster_entries") ?? 0
  });
}

export default giveaway;
