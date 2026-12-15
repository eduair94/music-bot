import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { dispatchFollow } from "../services/fleet/dispatcher";
import { configuredInstances, presenceInstances } from "../shared/fleet";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { isPrimary } from "../utils/instance";

/**
 * /follow — listen along: Bypass plays what the member who typed it plays on
 * Spotify, in their voice channel (services/follow). Reading Spotify needs
 * the Presence Intent, which only the fleet instances in
 * PRESENCE_INTENT_INSTANCES ask for (never the primary: its intent needs
 * Discord's review). The primary, which owns the slash commands, hands the
 * follow to one of them in this server (services/fleet/dispatcher
 * `dispatchFollow`), or offers to add one.
 *
 * Named "follow" rather than "listenalong": short, and the verb people use
 * for "do what I do"; one command with start/stop keeps the global command
 * list (Discord allows 100) from growing by two.
 */

/** Shown on the primary once a fleet instance that reads presences is configured. */
export function followAvailable(): boolean {
  if (!isPrimary) return false;
  const configured = new Set(configuredInstances().map((m) => m.instance));
  return presenceInstances().some((instance) => configured.has(instance));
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
    await dispatchFollow(interaction, interaction.options.getSubcommand() === "start");
  }
};
