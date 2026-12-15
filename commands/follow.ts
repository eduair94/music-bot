import { ChatInputCommandInteraction, GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { dispatchFollow } from "../services/fleet/dispatcher";
import { configuredInstances, presenceInstances } from "../shared/fleet";
import { mention } from "../structs/commandRegistry";
import { currentLocale, descriptionLocalizations, i18n } from "../utils/i18n";
import { hasPresenceIntent, isPrimary } from "../utils/instance";

/**
 * /follow — listen along: Bypass plays what the member who typed it plays on
 * Spotify, in their voice channel (services/follow). Reading Spotify needs
 * the Presence Intent, which only the instances in PRESENCE_INTENT_INSTANCES
 * ask for. A primary without it hands the follow to one of them in this
 * server (services/fleet/dispatcher `dispatchFollow`), or offers to add one.
 *
 * Named "follow" rather than "listenalong": short, and the verb people use
 * for "do what I do"; one command with start/stop keeps the global command
 * list (Discord allows 100) from growing by two.
 */

const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };

/** Shown where it can work: this instance reads presences, or the primary can hand it to one that does. */
export function followAvailable(): boolean {
  if (hasPresenceIntent) return true;
  if (!isPrimary) return false;
  const configured = new Set(configuredInstances().map((m) => m.instance));
  return presenceInstances().some((instance) => instance > 1 && configured.has(instance));
}

function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(
  builder: T,
  key: string
): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

export default {
  data: new SlashCommandBuilder()
    .setName("follow")
    .setDescription(i18n.__("follow.description"))
    .setDescriptionLocalizations(descriptionLocalizations("follow.description") ?? null)
    .addSubcommand((sub) => described(sub.setName("start"), "follow.start.description"))
    .addSubcommand((sub) => described(sub.setName("stop"), "follow.stop.description")),
  category: "music",
  cooldown: 3,
  isAvailable: followAvailable,

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const start = interaction.options.getSubcommand() === "start";
    const member = interaction.member as GuildMember;
    const privately = (content: string) =>
      interaction.deferred || interaction.replied
        ? interaction.editReply({ content, allowedMentions: NO_PINGS })
        : interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_PINGS });

    if (start && !member.voice.channel) {
      return privately(`🎧 ${i18n.__mf("follow.notInVoice", { command: mention("follow", "start") })}`);
    }
    if (await dispatchFollow(interaction, start)) return;
    if (!hasPresenceIntent) return privately(`🎧 ${i18n.__(start ? "follow.unavailable" : "follow.notFollowing")}`);

    await interaction.deferReply({ flags: EPHEMERAL });
    const { FollowService } = await import("../services/follow/service");
    const service = FollowService.getInstance();
    const outcome = start
      ? await service.start({ guild: interaction.guild, member, textChannelId: interaction.channelId, locale: currentLocale() })
      : await service.stop(interaction.guild, member);
    return privately(`${outcome.ok ? "🎧" : "⚠️"} ${outcome.message}`);
  }
};
