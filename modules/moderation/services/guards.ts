import {
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type MessageComponentInteraction,
  PermissionFlagsBits,
  type User
} from "discord.js";
import { MissingPermissionsException } from "../../../utils/MissingPermissionsException";
import { i18n } from "../../../utils/i18n";
import { type HierarchyRefusal, hierarchyRefusal } from "./hierarchyLogic";

/**
 * The checks every moderation command makes before it acts, in this order:
 * the moderator's own permission, the bot's permission (router message
 * "I'm missing permissions here: …"), then the role hierarchy. They all run
 * before the reply is deferred, so a refusal is a clean private message.
 */

export type ModPermission = "BanMembers" | "KickMembers" | "ModerateMembers" | "ManageGuild";

export function permissionName(permission: keyof typeof PermissionFlagsBits): string {
  const key = `moderation.permission.${permission}`;
  const text = i18n.__(key);
  return text === key ? permission : text;
}

/**
 * The refusal when the moderator lacks `permission`. Discord's command
 * permissions (setDefaultMemberPermissions) can be widened by a server in
 * Integrations; this keeps Bypass from banning for someone who could not
 * ban by hand.
 */
export function moderatorRefusal(interaction: ChatInputCommandInteraction<"cached"> | MessageComponentInteraction<"cached">, permission: ModPermission): string | null {
  if (interaction.memberPermissions.has(PermissionFlagsBits[permission])) return null;
  return `🔒 ${i18n.__mf("moderation.refuse.needPermission", { permission: permissionName(permission) })}`;
}

/** The bot's member in the server (cached by the Guilds intent; fetched once if not). */
export async function botMember(guild: Guild): Promise<GuildMember> {
  return guild.members.me ?? guild.members.fetchMe();
}

/** Throws the router's MissingPermissionsException when the bot lacks any of `permissions` server-wide. */
export function requireBotPermissions(me: GuildMember, permissions: ModPermission[]): void {
  const missing = permissions.filter((p) => !me.permissions.has(PermissionFlagsBits[p]));
  if (missing.length) throw new MissingPermissionsException(missing.map(permissionName));
}

/** The permissions the bot misses to post in `channel`, by name; empty when it can. */
export function missingChannelPermissions(me: GuildMember, channel: GuildTextBasedChannel): string[] {
  const needed: (keyof typeof PermissionFlagsBits)[] = ["ViewChannel", channel.isThread() ? "SendMessagesInThreads" : "SendMessages"];
  const perms = channel.permissionsFor(me);
  return needed.filter((p) => !perms?.has(PermissionFlagsBits[p])).map(permissionName);
}

/** The copy for a hierarchy refusal. */
export function hierarchyMessage(code: HierarchyRefusal, target: User): string {
  return `⛔ ${i18n.__mf(`moderation.refuse.${code}`, { user: `<@${target.id}>` })}`;
}

/**
 * Who may act on whom (hierarchyLogic.ts) with the real roles. `actor` is the
 * moderator, or the bot for automatic actions.
 */
export function hierarchyCheck(
  guild: Guild,
  actor: GuildMember,
  me: GuildMember,
  target: User,
  member: GuildMember | null,
  options: { botActs: boolean; isTimeout?: boolean }
): HierarchyRefusal | null {
  return hierarchyRefusal({
    actorId: actor.id,
    targetId: target.id,
    ownerId: guild.ownerId,
    botId: me.id,
    actorTop: actor.roles.highest.position,
    botTop: me.roles.highest.position,
    targetTop: member ? member.roles.highest.position : null,
    targetIsAdmin: member?.permissions.has(PermissionFlagsBits.Administrator) ?? false,
    botActs: options.botActs,
    isTimeout: options.isTimeout
  });
}

/** Discord's error text, without the stack. */
export function discordError(error: unknown): string {
  const message = (error as { message?: string })?.message ?? String(error);
  return message.split("\n")[0].slice(0, 200);
}
