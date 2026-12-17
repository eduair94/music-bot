import {
  ChatInputCommandInteraction,
  Guild,
  GuildBasedChannel,
  PermissionResolvable,
  PermissionsBitField,
  PermissionsString
} from "discord.js";
import { Command } from "../interfaces/Command";
import { i18n } from "./i18n";

export interface PermissionResult {
  result: boolean;
  missing: string[];
}

export async function checkPermissions(
  command: Command,
  interaction: ChatInputCommandInteraction
): Promise<PermissionResult> {
  if (!command.permissions) return { result: true, missing: [] };

  // Try to get from cache first, only fetch if needed
  const botId = interaction.client.user!.id;
  const member = interaction.guild!.members.cache.get(botId) 
    ?? await interaction.guild!.members.fetch({ user: botId });
  
  const requiredPermissions = command.permissions as PermissionResolvable[];
  const missing = member.permissions.missing(requiredPermissions);

  return { result: !Boolean(missing.length), missing };
}

/**
 * The permissions the bot lacks for an action of its own (creating a channel,
 * moving a member, forwarding a message…): in `channel` when given (its
 * overwrites count), else server-wide. Feature modules check before acting
 * and say which one is missing instead of failing silently.
 */
export function missingBotPermissions(
  guild: Guild,
  required: PermissionResolvable[],
  channel?: GuildBasedChannel | null
): PermissionsString[] {
  const me = guild.members.me;
  if (!me) return new PermissionsBitField(required).toArray();
  const permissions = channel ? channel.permissionsFor(me) : me.permissions;
  return permissions ? permissions.missing(required) : new PermissionsBitField(required).toArray();
}

/** "ManageChannels" → "Manage Channels", as Discord's settings name it; joined for a message. */
export function permissionNames(missing: readonly string[]): string {
  return missing.map((name) => name.replace(/([a-z])([A-Z])/g, "$1 $2")).join(", ");
}

/** The router's "I'm missing permissions here: …" line, for a check a command or button makes itself. */
export function missingPermissionsMessage(missing: readonly string[]): string {
  return `🔒 ${i18n.__mf("router.missingPermissions", { permissions: permissionNames(missing) })}`;
}
