import { ChannelType, PermissionFlagsBits, type Guild, type NewsChannel, type TextChannel } from "discord.js";
import { GuildSettings } from "../models/GuildSettings";
import { PRESET_IDS, buildApply, buildUndo, type PresetId, type QuickSetupInput, type SettingsLike } from "../shared/quickSetup";
import type { GuildEventType, IGuildSettings } from "../shared/types";
import { DatabaseService } from "./database";
import { GuildSettingsService } from "./guildSettings";
import { TelemetryService } from "./telemetry";
import { errorMessage, guildEvent } from "./telemetry/events";

/**
 * Quick setup from Discord (/setup): load the server's settings, let
 * shared/quickSetup.ts build the write, and persist it with ONE
 * `GuildSettingsService.updateSettings` call (a single `$set`, so a setup is
 * never half-applied; it also updates the cache and tells other processes).
 *
 * Reads are strict (`readSetupSettings`): straight from the database, never
 * the service's cache, which holds plain defaults for 30 s after a read error.
 * An apply built on those would wipe the DJ roles, lists and language, and its
 * undo snapshot would hold defaults. When the database can't be read or isn't
 * connected, apply and undo refuse with `reason: "db"` and change nothing
 * (`updateSettings` would otherwise keep a disconnected write in memory only).
 *
 * The preset logic is shared with the dashboard wizard; this module only
 * supplies the stored document, the Discord lookups and the side effects. It
 * never reads or writes `stay247` or `fleet.*`.
 */

/** `settings`: the server's settings after the call (as saved, or as they were on a no-op), defaults filled in. */
export type ApplyQuickSetupResult = { ok: true; noop: boolean; settings: SettingsLike } | { ok: false; reason: "db" };
export type UndoQuickSetupResult = { ok: true; editedSince: boolean } | { ok: false; reason: "none" | "expired" | "db" };

const databaseUp = (): boolean => DatabaseService.getInstance().isConnected();

/** The stored document (or nothing) with the schema defaults filled in, as a plain object. */
function withDefaults(guildId: string, stored: unknown): SettingsLike {
  const defaults = GuildSettingsService.getInstance().getDefaultSettings(guildId);
  const current = { ...defaults, ...((stored as Record<string, unknown> | null) ?? {}) } as Record<string, unknown>;
  delete current._id;
  delete current.__v;
  return current;
}

/**
 * The server's settings for setup, read strictly: straight from the database
 * (`GuildSettings.findOne(...).lean()`, bypassing the cache) with the schema
 * defaults filled in, as a plain object (what shared/quickSetup.ts expects: a
 * key absent from it would be snapshotted as null, and undo would write that
 * null back). Null when the database is not connected or the read fails:
 * callers then change nothing and say the database couldn't be reached.
 * Used for every setup read (apply, undo, and the flow's previews and
 * recommendation), so nothing in setup is ever built on cached defaults.
 */
export async function readSetupSettings(guildId: string): Promise<SettingsLike | null> {
  if (!databaseUp()) return null;
  try {
    const stored = await GuildSettings.findOne({ guildId }).lean();
    return withDefaults(guildId, stored);
  } catch (error) {
    console.warn(`[QuickSetup] Could not read the settings of ${guildId}:`, errorMessage(error));
    return null;
  }
}

/** The preset a stored quick-setup record names, if any (for the undo event). */
function recordedPreset(current: SettingsLike): PresetId | undefined {
  const preset = (current.quickSetup as { preset?: unknown } | null | undefined)?.preset;
  return PRESET_IDS.includes(preset as PresetId) ? (preset as PresetId) : undefined;
}

/**
 * Write a setup's `$set`, or null when it did not reach the database. The
 * connection is checked right before `updateSettings` (which checks it again
 * synchronously), so a disconnected write never lands in the cache only.
 */
async function writeSet(guildId: string, set: Record<string, unknown>): Promise<IGuildSettings | null> {
  if (!databaseUp()) return null;
  // updateSettings deletes keys from what it is given: hand it a copy.
  return GuildSettingsService.getInstance().updateSettings(guildId, { ...set } as Partial<IGuildSettings>);
}

/** Best effort: a telemetry failure must never fail (or undo the report of) a write that succeeded. */
function recordSetupEvent(
  guild: Guild,
  event: Extract<GuildEventType, "setup_applied" | "setup_undone">,
  preset: PresetId | undefined
): void {
  try {
    TelemetryService.getInstance().record(
      guildEvent({ guildId: guild.id, event, name: guild.name, memberCount: guild.memberCount, preset })
    );
  } catch (error) {
    console.warn(`[QuickSetup] Could not record ${event}:`, errorMessage(error));
  }
}

/**
 * Apply a preset to a server. `{ ok: true, noop: true }` when the server
 * already has exactly these values: nothing is written and the existing undo
 * snapshot is kept, so a double click cannot overwrite it. `reason: "db"` when
 * the settings could not be read, the database is not connected, or the write
 * failed (nothing changed).
 *
 * The caller checks that `userId` may change settings (the `settings`
 * permission group) before calling.
 */
export async function applyQuickSetupForGuild(guild: Guild, input: QuickSetupInput, userId: string): Promise<ApplyQuickSetupResult> {
  const current = await readSetupSettings(guild.id);
  if (!current) return { ok: false, reason: "db" };
  const result = buildApply(current, input, { surface: "discord", userId, now: new Date() });
  if (result.noop) return { ok: true, noop: true, settings: current };

  const saved = await writeSet(guild.id, result.set);
  if (!saved) return { ok: false, reason: "db" };

  recordSetupEvent(guild, "setup_applied", input.preset);
  return { ok: true, noop: false, settings: withDefaults(guild.id, saved) };
}

/**
 * Undo the last quick setup (one level, within 7 days). `editedSince` is true
 * when settings were changed after the apply, so the undo also reverted those
 * edits (the caller says so). `reason: "db"` as for apply.
 */
export async function undoQuickSetupForGuild(guild: Guild): Promise<UndoQuickSetupResult> {
  const current = await readSetupSettings(guild.id);
  if (!current) return { ok: false, reason: "db" };
  const result = buildUndo(current, new Date());
  if (!result.ok) return result;

  const saved = await writeSet(guild.id, result.set);
  if (!saved) return { ok: false, reason: "db" };

  recordSetupEvent(guild, "setup_undone", recordedPreset(current));
  return { ok: true, editedSince: result.editedSince };
}

/**
 * Members per role from `GET /guilds/{id}/roles/member-counts` (bot token;
 * keyed by role id, @everyone included). Null on any failure or odd answer:
 * callers then show the neutral "make sure someone has this role" reminder
 * instead of a count. Never a guess, never 0 for "unknown".
 */
export async function fetchRoleMemberCountsBot(guild: Guild): Promise<Record<string, number> | null> {
  try {
    const body: unknown = await guild.client.rest.get(`/guilds/${guild.id}/roles/member-counts`);
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const counts: Record<string, number> = {};
    for (const [roleId, count] of Object.entries(body)) {
      if (typeof count === "number" && Number.isFinite(count)) counts[roleId] = count;
    }
    return counts;
  } catch {
    return null;
  }
}

/**
 * Text and announcement channels where the bot can View Channel and Send
 * Messages (overwrites applied), in the server's order: by category, then
 * position. What the "music channel" picker may offer. Empty when the bot's
 * own member is not cached.
 */
export function postableTextChannels(guild: Guild): { id: string; name: string }[] {
  const me = guild.members.me;
  if (!me) return [];
  const order = (channel: TextChannel | NewsChannel) => [channel.parent?.rawPosition ?? -1, channel.rawPosition] as const;
  return [...guild.channels.cache.values()]
    .filter(
      (channel): channel is TextChannel | NewsChannel =>
        channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement
    )
    .filter((channel) => channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))
    .sort((a, b) => {
      const [categoryA, positionA] = order(a);
      const [categoryB, positionB] = order(b);
      return categoryA - categoryB || positionA - positionB;
    })
    .map((channel) => ({ id: channel.id, name: channel.name }));
}
