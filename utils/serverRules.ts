import { type BaseInteraction, GuildMember, PermissionFlagsBits } from "discord.js";
import { GuildSettingsService } from "../services/guildSettings";
import type { IGuildSettings } from "../shared/types";
import { i18n } from "./i18n";

/**
 * A server's own rules for who may use the bot where: blacklisted users,
 * allowed text channels and disabled commands. Slash commands check them in
 * the router (structs/Bot.ts `guildGate`); buttons that start something a
 * command also starts (e.g. "Play again" for /guess) check the same rules
 * here, so a server that turned a command off doesn't get it through a button.
 */

export type ServerRuleCode = "blacklisted" | "channelNotAllowed" | "commandDisabled";

export interface ServerRuleSubject {
  userId: string;
  /** Manage Server: exempt from channel and disabled-command rules (not from the blacklist). */
  isManager: boolean;
  channelId: string | null;
  /** The parent channel when the interaction happened in a thread. */
  parentId: string | null;
}

type RuleSettings = Pick<IGuildSettings, "blacklistedUsers" | "allowedTextChannels" | "disabledCommands">;

export function serverRuleRefusal(settings: RuleSettings, subject: ServerRuleSubject, commandName: string): ServerRuleCode | null {
  if (settings.blacklistedUsers?.includes(subject.userId)) return "blacklisted";
  if (subject.isManager) return null;

  const allowed = settings.allowedTextChannels ?? [];
  if (subject.channelId && allowed.length) {
    // Threads inherit their parent's permission.
    const ok = allowed.includes(subject.channelId) || Boolean(subject.parentId && allowed.includes(subject.parentId));
    if (!ok) return "channelNotAllowed";
  }

  if (settings.disabledCommands?.includes(commandName)) return "commandDisabled";
  return null;
}

/** The refusal to send privately, or null when the member may go ahead. */
export async function serverRuleMessage(interaction: BaseInteraction<"cached">, commandName: string): Promise<string | null> {
  const settings = await GuildSettingsService.getInstance().getSettings(interaction.guildId);
  const channel = interaction.channel;
  const member = interaction.member as GuildMember;
  const code = serverRuleRefusal(
    settings,
    {
      userId: interaction.user.id,
      isManager: member.permissions.has(PermissionFlagsBits.ManageGuild),
      channelId: interaction.channelId ?? null,
      parentId: channel?.isThread() ? channel.parentId : null
    },
    commandName
  );
  switch (code) {
    case "blacklisted":
      return `❌ ${i18n.__("router.blacklisted")}`;
    case "channelNotAllowed":
      return `❌ ${i18n.__("router.channelNotAllowed")}`;
    case "commandDisabled":
      return `🚫 ${i18n.__mf("router.commandDisabled", { name: commandName })}`;
    default:
      return null;
  }
}

/** Whether the server turned `commandName` off. False when settings can't be read. */
export async function isCommandDisabled(guildId: string, commandName: string): Promise<boolean> {
  try {
    const settings = await GuildSettingsService.getInstance().getSettings(guildId);
    return Boolean(settings.disabledCommands?.includes(commandName));
  } catch {
    return false;
  }
}
