import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel
} from "discord.js";
import { GuildSettingsService } from "../services/guildSettings";
import { PlayerPanelService } from "../services/playerPanel";
import { joinedReply } from "../services/stationMenu";
import { Stay247Service } from "../services/stay247";
import { DiscordPlayerService } from "../services/discordPlayer";
import { noteRefusal } from "../services/telemetry/events";
import { i18n } from "../utils/i18n";
import { hasPremiumFeature, requirePremiumFeature } from "../utils/premiumCheck";
import { stay247Trial } from "../services/growth/stay247Trial";
import { handStay247, servingInstance } from "../services/fleet/dispatcher";
import { stay247Of } from "../utils/instance";
import { listenersElsewhere } from "../utils/playFlow";
import { cantJoinHint, cantJoinMessage, voiceBarriers } from "../utils/voiceAccess";

/**
 * /247 — keep the bot in its voice channel (also through restarts).
 * Founder perk, or 12 h with a vote; free on a server's first day
 * (services/growth/stay247Trial). Turning it off is always allowed.
 */
export default {
  data: new SlashCommandBuilder()
    .setName("247")
    .setDescription(i18n.__("247.description"))
    .addBooleanOption((option) => option.setName("enabled").setDescription(i18n.__("common.optionToggle")))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  category: "music",

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const member = interaction.member as GuildMember;
    const settings = await GuildSettingsService.getInstance().getSettings(interaction.guildId);

    // Fleet: another Bypass instance plays in the member's channel; 24/7 is its own.
    const instance = await servingInstance(interaction);
    if (instance) {
      const on = interaction.options.getBoolean("enabled") ?? !stay247Of(settings, instance)?.enabled;
      if (on && !(await mayTurnOn(interaction))) return;
      return handStay247(interaction, instance, on);
    }

    const enabled = interaction.options.getBoolean("enabled") ?? !stay247Of(settings)?.enabled;
    const service = Stay247Service.getInstance();

    if (!enabled) {
      await service.disable(interaction.guild);
      const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
      if (queue && !queue.deleted) PlayerPanelService.getInstance().refresh(queue, true);
      return interaction.reply({
        content: `🌙 ${i18n.__mf("stay247.disabledNow", { minutes: Math.round((settings.autoLeaveTimeout ?? 300) / 60) })}`
      });
    }

    // Premium gate (or the first-day trial): replies with the Founder/vote offer when neither applies.
    const access = await mayTurnOn(interaction);
    if (!access) return;

    const voice = member.voice.channel ?? interaction.guild.members.me?.voice.channel ?? null;
    if (!voice) {
      return interaction.reply({ content: `🔇 ${i18n.__("stay247.needVoice")}`, flags: MessageFlags.Ephemeral });
    }
    // Never move the bot (now or after a restart) away from people listening elsewhere.
    const busyIn = listenersElsewhere(interaction.guild, voice.id);
    if (busyIn) {
      return interaction.reply({ content: `🎧 ${i18n.__mf("play.botNotInChannel", { channel: `<#${busyIn.id}>` })}`, flags: MessageFlags.Ephemeral });
    }

    // Said now: joining does not fail, so 24/7 was saved for a channel the bot never got into.
    const missing = voiceBarriers(voice, interaction.guild.members.me);
    if (missing.length) {
      noteRefusal(interaction, "cantJoin", missing.join(","));
      return interaction.reply({ content: cantJoinMessage(`<#${voice.id}>`, missing) + cantJoinHint(missing), flags: MessageFlags.Ephemeral });
    }

    const channel = interaction.channel;
    // A voice channel's own chat counts: the player goes there when /247 was used in it.
    const text = channel && !channel.isThread() ? (channel as TextChannel) : null;
    await interaction.deferReply();
    await service.enable(interaction.guild, voice, text, interaction.user.id);
    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    if (queue && !queue.deleted) PlayerPanelService.getInstance().refresh(queue, true);
    const lines = [`🌙 ${i18n.__mf("stay247.enabledHere", { channel: `<#${voice.id}>` })}`];
    if (access !== true) lines.push(`-# 🎁 ${i18n.__mf("stay247.trialOn", { time: `<t:${Math.floor(+access / 1000)}:R>` })}`);
    return interaction.editReply(joinedReply(lines.join("\n"), queue, "247"));
  }
};

/**
 * Whether the member may turn 24/7 on: `true` with Founder or a vote, the
 * end of the server's free first day while that lasts, or `false` after
 * replying with the Founder/vote offer.
 */
async function mayTurnOn(interaction: ChatInputCommandInteraction<"cached">): Promise<true | Date | false> {
  if (await hasPremiumFeature(interaction.user.id, "stay_24_7")) return true;
  const trial = await stay247Trial(interaction.guildId);
  if (trial?.active) return trial.endsAt;
  return (await requirePremiumFeature(interaction, "stay_24_7")) ? true : false;
}
