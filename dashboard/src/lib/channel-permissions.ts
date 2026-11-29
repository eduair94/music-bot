/**
 * Discord channel permission math, shared by the dashboard routes: what a
 * member (or the bot itself) can do in a channel once @everyone, role and
 * member overwrites are applied on top of the server-wide permissions.
 * Pure functions, no I/O.
 */

export interface Overwrite {
  id: string;
  type: number; // 0 role, 1 member
  allow: string;
  deny: string;
}

/** A channel as Discord returns it from GET /guilds/{id}/channels. */
export interface RawChannel {
  id: string;
  name: string;
  type: number;
  position: number;
  parent_id: string | null;
  permission_overwrites?: Overwrite[];
}

/** The part of a role the permission math needs. */
export interface PermissionRole {
  id: string;
  permissions: string;
}

/** The part of a guild member the permission math needs. */
export interface MemberLike {
  roles: string[];
  user?: { id: string };
}

export const VIEW_CHANNEL = BigInt(0x400);
export const SEND_MESSAGES = BigInt(0x800);
export const ADMINISTRATOR = BigInt(0x8);
const ZERO = BigInt(0);

export function bits(value: string | undefined): bigint {
  try {
    return BigInt(value ?? "0");
  } catch {
    return ZERO;
  }
}

/** Server-wide permissions: @everyone (the role whose id is the guild id) plus the member's roles. */
export function basePermissions(roles: readonly PermissionRole[], memberRoleIds: ReadonlySet<string>, guildId: string): bigint {
  let base = ZERO;
  for (const role of roles) {
    if (role.id === guildId || memberRoleIds.has(role.id)) base |= bits(role.permissions);
  }
  return base;
}

/**
 * Whether a member has every bit of `required` in a channel: base permissions
 * from @everyone and their roles, then the channel's overwrites (@everyone,
 * roles, member). Administrators bypass overwrites.
 */
function hasChannelPermissions(
  channel: RawChannel,
  base: bigint,
  guildId: string,
  roleIds: ReadonlySet<string>,
  userId: string,
  required: bigint
): boolean {
  if ((base & ADMINISTRATOR) === ADMINISTRATOR) return true;
  let perms = base;
  const overwrites = channel.permission_overwrites ?? [];
  const everyone = overwrites.find((o) => o.id === guildId);
  if (everyone) perms = (perms & ~bits(everyone.deny)) | bits(everyone.allow);
  let allow = ZERO;
  let deny = ZERO;
  for (const o of overwrites) {
    if (o.type === 0 && o.id !== guildId && roleIds.has(o.id)) {
      allow |= bits(o.allow);
      deny |= bits(o.deny);
    }
  }
  perms = (perms & ~deny) | allow;
  const own = overwrites.find((o) => o.type === 1 && o.id === userId);
  if (own) perms = (perms & ~bits(own.deny)) | bits(own.allow);
  return (perms & required) === required;
}

/** Whether a member can see a channel. */
export function canView(channel: RawChannel, base: bigint, guildId: string, roleIds: ReadonlySet<string>, userId: string): boolean {
  return hasChannelPermissions(channel, base, guildId, roleIds, userId, VIEW_CHANNEL);
}

/** Whether the bot can post in a channel: View Channel and Send Messages after the overwrites. */
export function canBotPost(channel: RawChannel, botMember: MemberLike, roles: readonly PermissionRole[], guildId: string): boolean {
  const roleIds = new Set(botMember.roles);
  const base = basePermissions(roles, roleIds, guildId);
  return hasChannelPermissions(channel, base, guildId, roleIds, botMember.user?.id ?? "", VIEW_CHANNEL | SEND_MESSAGES);
}
