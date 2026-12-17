import {
  CategoryChannel,
  ChannelType,
  ChatInputCommandInteraction,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
  VoiceChannel
} from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { MAX_NAME_LENGTH, MAX_USER_LIMIT } from "../services/roomLogic";
import {
  claim,
  disableSetup,
  kick,
  permit,
  privateCard,
  rename,
  roomOfMember,
  saveSetup,
  setFlag,
  setLimit,
  transfer,
  type FlagAction,
  type RoomContext
} from "../services/rooms";

const loc = (key: string) => descriptionLocalizations(key) ?? {};

/**
 * /room — your temporary voice room ("Join to create", services/rooms.ts).
 * name, limit, lock, unlock, hide, unhide, permit, kick, transfer act on the
 * room you are in and own; claim takes over one whose owner left. setup and
 * disable (Manage Channels) choose the hub channel that makes the rooms.
 */
const room: Command = {
  data: new SlashCommandBuilder()
    .setName("room")
    .setDescription(i18n.__("rooms.description"))
    .setDescriptionLocalizations(loc("rooms.description"))
    .addSubcommand((sub) =>
      sub
        .setName("name")
        .setDescription(i18n.__("rooms.nameDescription"))
        .setDescriptionLocalizations(loc("rooms.nameDescription"))
        .addStringOption((o) =>
          o
            .setName("name")
            .setDescription(i18n.__("rooms.option.name"))
            .setDescriptionLocalizations(loc("rooms.option.name"))
            .setMaxLength(MAX_NAME_LENGTH)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("limit")
        .setDescription(i18n.__("rooms.limitDescription"))
        .setDescriptionLocalizations(loc("rooms.limitDescription"))
        .addIntegerOption((o) =>
          o
            .setName("limit")
            .setDescription(i18n.__("rooms.option.limit"))
            .setDescriptionLocalizations(loc("rooms.option.limit"))
            .setMinValue(0)
            .setMaxValue(MAX_USER_LIMIT)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("lock").setDescription(i18n.__("rooms.lockDescription")).setDescriptionLocalizations(loc("rooms.lockDescription"))
    )
    .addSubcommand((sub) =>
      sub.setName("unlock").setDescription(i18n.__("rooms.unlockDescription")).setDescriptionLocalizations(loc("rooms.unlockDescription"))
    )
    .addSubcommand((sub) =>
      sub.setName("hide").setDescription(i18n.__("rooms.hideDescription")).setDescriptionLocalizations(loc("rooms.hideDescription"))
    )
    .addSubcommand((sub) =>
      sub.setName("unhide").setDescription(i18n.__("rooms.unhideDescription")).setDescriptionLocalizations(loc("rooms.unhideDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("permit")
        .setDescription(i18n.__("rooms.permitDescription"))
        .setDescriptionLocalizations(loc("rooms.permitDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("rooms.option.permitMember"))
            .setDescriptionLocalizations(loc("rooms.option.permitMember"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("kick")
        .setDescription(i18n.__("rooms.kickDescription"))
        .setDescriptionLocalizations(loc("rooms.kickDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("rooms.option.kickMember"))
            .setDescriptionLocalizations(loc("rooms.option.kickMember"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("transfer")
        .setDescription(i18n.__("rooms.transferDescription"))
        .setDescriptionLocalizations(loc("rooms.transferDescription"))
        .addUserOption((o) =>
          o
            .setName("member")
            .setDescription(i18n.__("rooms.option.transferMember"))
            .setDescriptionLocalizations(loc("rooms.option.transferMember"))
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("claim").setDescription(i18n.__("rooms.claimDescription")).setDescriptionLocalizations(loc("rooms.claimDescription"))
    )
    .addSubcommand((sub) =>
      sub
        .setName("setup")
        .setDescription(i18n.__("rooms.setupDescription"))
        .setDescriptionLocalizations(loc("rooms.setupDescription"))
        .addChannelOption((o) =>
          o
            .setName("hub")
            .setDescription(i18n.__("rooms.option.hub"))
            .setDescriptionLocalizations(loc("rooms.option.hub"))
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(true)
        )
        .addChannelOption((o) =>
          o
            .setName("category")
            .setDescription(i18n.__("rooms.option.category"))
            .setDescriptionLocalizations(loc("rooms.option.category"))
            .addChannelTypes(ChannelType.GuildCategory)
        )
        .addStringOption((o) =>
          o
            .setName("name")
            .setDescription(i18n.__("rooms.option.template"))
            .setDescriptionLocalizations(loc("rooms.option.template"))
            .setMaxLength(MAX_NAME_LENGTH)
        )
        .addIntegerOption((o) =>
          o
            .setName("limit")
            .setDescription(i18n.__("rooms.option.defaultLimit"))
            .setDescriptionLocalizations(loc("rooms.option.defaultLimit"))
            .setMinValue(0)
            .setMaxValue(MAX_USER_LIMIT)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("disable").setDescription(i18n.__("rooms.disableDescription")).setDescriptionLocalizations(loc("rooms.disableDescription"))
    ),
  cooldown: 3,
  category: "community",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const sub = interaction.options.getSubcommand();
    if (sub === "setup" || sub === "disable") return configure(interaction, sub);

    const ctx = await roomOfMember(interaction.guild, interaction.user.id);
    if (typeof ctx === "string") return replyPrivately(interaction, ctx);
    return replyPrivately(interaction, await act(interaction, sub, ctx));
  }
};

const FLAGS = new Set<string>(["lock", "unlock", "hide", "unhide"]);

async function act(interaction: ChatInputCommandInteraction<"cached">, sub: string, ctx: RoomContext): Promise<string> {
  const userId = interaction.user.id;
  if (FLAGS.has(sub)) return setFlag(ctx, userId, sub as FlagAction);
  if (sub === "claim") return claim(ctx, userId);
  if (sub === "name") return rename(ctx, interaction.member, interaction.options.getString("name", true));
  if (sub === "limit") return setLimit(ctx, userId, interaction.options.getInteger("limit", true));
  const target = interaction.options.getMember("member");
  if (!(target instanceof GuildMember)) return `ℹ️ ${i18n.__("rooms.notAMember")}`;
  if (sub === "permit") return permit(ctx, userId, target);
  if (sub === "kick") return kick(ctx, userId, target);
  return transfer(ctx, userId, target);
}

async function configure(interaction: ChatInputCommandInteraction<"cached">, sub: "setup" | "disable"): Promise<unknown> {
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageChannels)) {
    return replyPrivately(interaction, `🔒 ${i18n.__("rooms.setup.needsManage")}`);
  }
  if (sub === "disable") return replyPrivately(interaction, await disableSetup(interaction.guildId));
  const result = await saveSetup(interaction.guild, {
    hub: interaction.options.getChannel("hub", true) as VoiceChannel,
    category: (interaction.options.getChannel("category") as CategoryChannel | null) ?? null,
    nameTemplate: interaction.options.getString("name"),
    userLimit: interaction.options.getInteger("limit") ?? 0
  });
  if (typeof result === "string") return replyPrivately(interaction, result);
  return interaction.reply(privateCard(result));
}

export default room;
