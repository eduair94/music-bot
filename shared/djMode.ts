/**
 * DJ-only mode and DJs by name, on top of the permission rules
 * (shared/permissions.ts). /dj in Discord edits the same PermissionConfig the
 * dashboard edits, so both always agree:
 *
 *  - DJ-only mode = every music control that changes what everyone hears
 *    (DJ_GROUPS) set to the "dj" mode. The usual ways through stay as the
 *    server set them: server admins (Manage Server, the admin role) always,
 *    the song's requester for skip/remove (`requesterCanSkipOwn`), a member
 *    alone with the bot (`aloneIsDj`), and vote-skip for everyone else.
 *  - A DJ by name = on the allow list of every DJ_GROUPS control. The
 *    dashboard shows those people under each control's allow list.
 *  - DJ roles = `djRoles`.
 *
 * Pure and dependency-free (imported from both builds). Every function
 * returns a new configuration and leaves its input alone.
 */
import {
  LEGACY_DJ_GROUPS,
  PERMISSION_LIMITS,
  normalizeConfig,
  type Group,
  type GroupMode,
  type PermissionConfig
} from "./permissions";

/**
 * The controls DJ-only mode limits: pause/resume/seek/previous, skip, queue
 * edits (remove, move, shuffle, clear), volume, effects, loop/autoplay and
 * stop/leave. Adding songs and lyrics stay open.
 */
export const DJ_GROUPS: readonly Group[] = LEGACY_DJ_GROUPS;

/** "mixed": some DJ controls are limited and some are open (set group by group on the dashboard). */
export type DjModeState = "on" | "off" | "mixed";

export type DjChange =
  | { ok: true; config: PermissionConfig }
  | { ok: false; reason: "already" | "notDj" | "full" };

/** A copy the caller may change freely. */
const copyOf = (config: PermissionConfig): PermissionConfig => normalizeConfig(config);

export function djModeState(config: PermissionConfig): DjModeState {
  const modes = DJ_GROUPS.map((group) => config.groups[group].mode);
  if (modes.every((mode) => mode === "everyone")) return "off";
  if (modes.every((mode) => mode !== "everyone")) return "on";
  return "mixed";
}

/**
 * DJ-only mode on: every DJ control needs a DJ (a control already limited to
 * admins stays so). Off: everyone may use them again.
 */
export function setDjMode(config: PermissionConfig, on: boolean): PermissionConfig {
  const next = copyOf(config);
  for (const group of DJ_GROUPS) {
    const current = next.groups[group].mode;
    const mode: GroupMode = on ? (current === "admins" ? "admins" : "dj") : "everyone";
    next.groups[group].mode = mode;
  }
  return next;
}

/** Members who are DJs by name: on the allow list of every DJ control. */
export function djUsers(config: PermissionConfig): string[] {
  const [first, ...rest] = DJ_GROUPS.map((group) => config.groups[group].allowUsers);
  return first.filter((id) => rest.every((list) => list.includes(id)));
}

/** Make a member a DJ: on every DJ control's allow list, off its deny lists. */
export function grantDj(config: PermissionConfig, userId: string): DjChange {
  if (djUsers(config).includes(userId)) return { ok: false, reason: "already" };
  const next = copyOf(config);
  for (const group of DJ_GROUPS) {
    const rule = next.groups[group];
    if (!rule.allowUsers.includes(userId) && rule.allowUsers.length >= PERMISSION_LIMITS.list) return { ok: false, reason: "full" };
    if (!rule.allowUsers.includes(userId)) rule.allowUsers.push(userId);
    rule.denyUsers = rule.denyUsers.filter((id) => id !== userId);
  }
  return { ok: true, config: next };
}

/** Stop a member being a DJ by name (their roles may still make them one). */
export function revokeDj(config: PermissionConfig, userId: string): DjChange {
  if (!DJ_GROUPS.some((group) => config.groups[group].allowUsers.includes(userId))) return { ok: false, reason: "notDj" };
  const next = copyOf(config);
  for (const group of DJ_GROUPS) {
    next.groups[group].allowUsers = next.groups[group].allowUsers.filter((id) => id !== userId);
  }
  return { ok: true, config: next };
}

export function addDjRole(config: PermissionConfig, roleId: string): DjChange {
  if (config.djRoles.includes(roleId)) return { ok: false, reason: "already" };
  if (config.djRoles.length >= PERMISSION_LIMITS.djRoles) return { ok: false, reason: "full" };
  const next = copyOf(config);
  next.djRoles.push(roleId);
  return { ok: true, config: next };
}

export function removeDjRole(config: PermissionConfig, roleId: string): DjChange {
  if (!config.djRoles.includes(roleId)) return { ok: false, reason: "notDj" };
  const next = copyOf(config);
  next.djRoles = next.djRoles.filter((id) => id !== roleId);
  return { ok: true, config: next };
}

/**
 * The ways through DJ-only mode a server switches (/dj options, or the
 * dashboard's permission options). A field left out stays as it is.
 */
export interface DjExemptions {
  /** The song's requester may skip or remove it. */
  requesterCanSkipOwn?: boolean;
  /** A member alone with the bot counts as a DJ. */
  aloneIsDj?: boolean;
  /** Members who are not DJs vote to skip. */
  voteSkip?: boolean;
  /** Share of the listeners a vote-skip needs, 1-100. */
  votePercentage?: number;
}

export function setDjExemptions(config: PermissionConfig, change: DjExemptions): DjChange {
  const next = copyOf(config);
  const options = next.options;
  if (change.requesterCanSkipOwn !== undefined) options.requesterCanSkipOwn = change.requesterCanSkipOwn;
  if (change.aloneIsDj !== undefined) options.aloneIsDj = change.aloneIsDj;
  if (change.voteSkip !== undefined) options.voteSkip.enabled = change.voteSkip;
  if (change.votePercentage !== undefined) options.voteSkip.percentage = Math.min(100, Math.max(1, Math.round(change.votePercentage)));
  const before = config.options;
  const same =
    options.requesterCanSkipOwn === before.requesterCanSkipOwn &&
    options.aloneIsDj === before.aloneIsDj &&
    options.voteSkip.enabled === before.voteSkip.enabled &&
    options.voteSkip.percentage === before.voteSkip.percentage;
  return same ? { ok: false, reason: "already" } : { ok: true, config: next };
}

/**
 * The rules with `group` limited to DJs, to ask "is this member a DJ for
 * that control?" whatever the server's own mode for it is.
 */
export function asDjOnly(config: PermissionConfig, group: Group): PermissionConfig {
  const next = copyOf(config);
  if (next.groups[group].mode === "everyone") next.groups[group].mode = "dj";
  return next;
}
