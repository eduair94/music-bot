import { ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { openSetup } from "../services/setupFlow";
import { i18n } from "../utils/i18n";

/**
 * /setup — quick setup in about a minute: who controls the music (Friends,
 * Community or DJs only), the DJ role, the language and where commands work.
 * Hidden from regular members (Manage Server); the flow still checks the
 * server's `settings` permission group. The walk lives in services/setupFlow.ts.
 */
export default {
  data: new SlashCommandBuilder()
    .setName("setup")
    .setDescription(i18n.__("setup.description"))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  cooldown: 3,
  category: "settings",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    return openSetup(interaction);
  }
};
