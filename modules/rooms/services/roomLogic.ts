/**
 * The rules of temporary voice rooms (services/rooms.ts), free of Discord and
 * Mongo so they are tested on their own: names, limits, who may claim or take
 * over a room, the permission overwrites a room's state calls for, and the
 * rate limits Discord puts on creating and renaming channels.
 */

/** Discord's channel name limit. */
export const MAX_NAME_LENGTH = 100;
/** Discord's voice user limit (0 = no limit). */
export const MAX_USER_LIMIT = 99;
/** A member who joins the hub again this soon gets no second room (join/leave spam). */
export const CREATE_COOLDOWN_MS = 10_000;
/** Discord allows 2 renames of a channel per 10 minutes; a third waits in discord.js's queue for minutes. */
export const RENAMES_PER_WINDOW = 2;
export const RENAME_WINDOW_MS = 10 * 60_000;

/**
 * A room's name from the server's template: `{user}` becomes the owner's
 * display name. Never a mention or a ping (`@everyone`, `<@id>`), never a
 * line break; at most 100 characters; `fallback` when nothing is left
 * (empty when the fallback is empty too: a name typed by hand that was
 * only mentions).
 */
export function renderRoomName(template: string, values: { user: string }, fallback = ""): string {
  const filled = template.replace(/\{user\}/gi, () => values.user);
  return sanitizeName(filled) || sanitizeName(fallback);
}

function sanitizeName(text: string): string {
  return text
    .replace(/<(?:@[!&]?|#)\d+>/g, "")
    .replace(/@(everyone|here)/gi, "$1")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

/** A user limit Discord accepts: a whole number from 0 (none) to 99. */
export function clampLimit(limit: number | null | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return 0;
  return Math.min(MAX_USER_LIMIT, Math.max(0, Math.round(limit)));
}

export type ClaimRefusal = "alreadyOwner" | "notInRoom" | "ownerPresent";

/** Whether a member may take over a room: they are in it and its owner isn't. */
export function claimRefusal(state: { claimantId: string; ownerId: string; claimantInRoom: boolean; ownerInRoom: boolean }): ClaimRefusal | null {
  if (state.claimantId === state.ownerId) return "alreadyOwner";
  if (!state.claimantInRoom) return "notInRoom";
  if (state.ownerInRoom) return "ownerPresent";
  return null;
}

export type TransferRefusal = "self" | "bot" | "notInRoom";

/** Whether the owner may hand the room to `newOwner`: someone else, a person, in the room now. */
export function transferRefusal(state: { ownerId: string; newOwnerId: string; newOwnerIsBot: boolean; newOwnerInRoom: boolean }): TransferRefusal | null {
  if (state.newOwnerId === state.ownerId) return "self";
  if (state.newOwnerIsBot) return "bot";
  if (!state.newOwnerInRoom) return "notInRoom";
  return null;
}

/** Ms a member still waits before the hub makes them another room (0 = now). */
export function creationWait(lastCreatedAt: number | undefined, now: number, cooldownMs = CREATE_COOLDOWN_MS): number {
  if (lastCreatedAt === undefined) return 0;
  return Math.max(0, lastCreatedAt + cooldownMs - now);
}

/** The renames still inside Discord's window. */
export function recentRenames(history: readonly number[], now: number): number[] {
  return history.filter((at) => now - at < RENAME_WINDOW_MS);
}

/** Ms until the channel may be renamed again without Discord holding the request (0 = now). */
export function renameWait(history: readonly number[], now: number): number {
  const recent = recentRenames(history, now).sort((a, b) => a - b);
  if (recent.length < RENAMES_PER_WINDOW) return 0;
  return Math.max(0, recent[recent.length - RENAMES_PER_WINDOW] + RENAME_WINDOW_MS - now);
}

/** A room nobody is in, the music bot aside: it goes. */
export function isEmpty(members: Iterable<{ bot: boolean }>): boolean {
  for (const member of members) if (!member.bot) return false;
  return true;
}

// ------------------------------------------------------------ overwrites

/** Allow (true), deny (false) or inherit (null), as discord.js's overwrite edit options take them. */
export type Setting = boolean | null;
export type ManagedPermission = "ViewChannel" | "Connect" | "ManageChannels" | "MoveMembers";

export interface OverwritePlanEntry {
  id: string;
  type: "role" | "member";
  options: Partial<Record<ManagedPermission, Setting>>;
}

export interface RoomAccess {
  /** The server id: its @everyone role. */
  everyoneId: string;
  botId: string;
  ownerId: string;
  locked: boolean;
  hidden: boolean;
  permitted: readonly string[];
  blocked: readonly string[];
  /**
   * What the room's category sets for @everyone, restored on unlock and
   * unhide (a private category stays private when a room is "shown").
   */
  base: { view: Setting; connect: Setting };
}

/**
 * The overwrites a room's state calls for, on the ids the room manages:
 * @everyone (lock, hide), the bot (so it can always manage and move), the
 * owner and permitted members (in even when locked or hidden), blocked
 * members (kicked: no Connect). Everything else on the channel is left alone.
 */
export function desiredOverwrites(state: RoomAccess): OverwritePlanEntry[] {
  const entries: OverwritePlanEntry[] = [
    {
      id: state.everyoneId,
      type: "role",
      options: { ViewChannel: state.hidden ? false : state.base.view, Connect: state.locked ? false : state.base.connect }
    },
    { id: state.botId, type: "member", options: { ViewChannel: true, Connect: true, ManageChannels: true, MoveMembers: true } },
    { id: state.ownerId, type: "member", options: { ViewChannel: true, Connect: true } }
  ];
  const taken = new Set([state.botId, state.ownerId]);
  for (const id of state.permitted) {
    if (taken.has(id)) continue;
    taken.add(id);
    entries.push({ id, type: "member", options: { ViewChannel: true, Connect: true } });
  }
  for (const id of state.blocked) {
    if (taken.has(id)) continue;
    taken.add(id);
    entries.push({ id, type: "member", options: { Connect: false } });
  }
  return entries;
}

/** Member ids the room managed before and no longer does (an ex-owner, an un-permitted member): their overwrite goes. */
export function staleMemberIds(before: RoomAccess, after: RoomAccess): string[] {
  const keep = new Set(desiredOverwrites(after).map((e) => e.id));
  return desiredOverwrites(before)
    .filter((e) => e.type === "member" && !keep.has(e.id))
    .map((e) => e.id);
}

/** Add `id` to a member list once, and take it out of another (permit unblocks, kick un-permits). */
export function moveBetween(add: readonly string[], remove: readonly string[], id: string): { add: string[]; remove: string[] } {
  return { add: add.includes(id) ? [...add] : [...add, id], remove: remove.filter((x) => x !== id) };
}

/**
 * The entries whose settings changed between two states: only those are
 * sent to Discord (one request per overwrite), not the whole plan.
 */
export function changedEntries(before: RoomAccess, after: RoomAccess): OverwritePlanEntry[] {
  const previous = new Map(desiredOverwrites(before).map((e) => [e.id, e]));
  return desiredOverwrites(after).filter((e) => {
    const old = previous.get(e.id);
    return !old || old.type !== e.type || !sameOptions(old.options, e.options);
  });
}

function sameOptions(a: OverwritePlanEntry["options"], b: OverwritePlanEntry["options"]): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<ManagedPermission>;
  for (const key of keys) if ((a[key] ?? null) !== (b[key] ?? null)) return false;
  return true;
}

export interface OverwriteBits {
  id: string;
  type: "role" | "member";
  allow: bigint;
  deny: bigint;
}

/**
 * A new room's overwrites: its category's (so a private category's rules
 * carry over), with the room's plan applied on top, flag by flag.
 * `flags` maps a permission name to its bit (discord.js PermissionFlagsBits).
 */
export function mergeOverwrites(
  existing: readonly OverwriteBits[],
  plan: readonly OverwritePlanEntry[],
  flags: Record<ManagedPermission, bigint>
): OverwriteBits[] {
  const byId = new Map(existing.map((o) => [o.id, { ...o }]));
  for (const entry of plan) {
    const current = byId.get(entry.id) ?? { id: entry.id, type: entry.type, allow: 0n, deny: 0n };
    for (const [name, value] of Object.entries(entry.options) as [ManagedPermission, Setting][]) {
      const bit = flags[name];
      current.allow &= ~bit;
      current.deny &= ~bit;
      if (value === true) current.allow |= bit;
      else if (value === false) current.deny |= bit;
    }
    byId.set(entry.id, current);
  }
  return [...byId.values()];
}
