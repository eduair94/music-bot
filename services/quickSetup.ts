import { ChannelType, PermissionFlagsBits, type Guild, type NewsChannel, type TextChannel } from "discord.js";
import { buildApply, buildUndo, type QuickSetupInput, type SettingsLike } from "../shared/quickSetup";
import type { GuildEventType, IGuildSettings } from "../shared/types";
import { GuildSettingsService } from "./guildSettings";
import { TelemetryService } from "./telemetry";
import { errorMessage, guildEvent } from "./telemetry/events";

/**
 * Quick setup from Discord (/setup): load the server's settings, let
 * shared/quickSetup.ts build the write, and persist it with ONE
 * `GuildSettingsService.updateSettings` call (a single `$set`, so a setup is
 * never half-applied; it also updates the cache and tells other processes).
 *
 * The preset logic is shared with the dashboard wizard; this module only
 * supplies the stored document, the Discord lookups and the side effects. It
 * never reads or writes `stay247` or `fleet.*`.
 */

export type ApplyQuickSetupResult = { ok: true; noop: boolean } | { ok: false; reason: "db" };
export type UndoQuickSetupResult = { ok: true; editedSince: boolean } | { ok: false; reason: "none" | "expired" | "db" };

/**
 * The stored settings with the schema defaults filled in, as a plain object
 * (what shared/quickSetup.ts expects: a key absent from it would be
 * snapshotted as null, and undo would write that null back). Never a Mongoose
 * document: `getSettings` returns plain objects.
 */
export async function currentSettings(guildId: string): Promise<SettingsLike> {
  const service = GuildSettingsService.getInstance();
  const stored = await service.getSettings(guildId);
  return { ...service.getDefaultSettings(guildId), ...stored } as unknown as SettingsLike;
}

/** Best effort: a telemetry failure must never fail (or undo the report of) a write that succeeded. */
function recordSetupEvent(guild: Guild, event: Extract<GuildEventType, "setup_applied" | "setup_undone">): void {
  try {
    TelemetryService.getInstance().record(
      guildEvent({ guildId: guild.id, event, name: guild.name, memberCount: guild.memberCount })
    );
  } catch (error) {
    console.warn(`[QuickSetup] Could not record ${event}:`, errorMessage(error));
  }
}

/**
 * Apply a preset to a server. `{ ok: true, noop: true }` when the server
 * already has exactly these values: nothing is written and the existing undo
 * snapshot is kept, so a double click cannot overwrite it. `reason: "db"` when
 * the write failed (nothing changed).
 *
 * The caller checks that `userId` may change settings (the `settings`
 * permission group) before calling.
 */
export async function applyQuickSetupForGuild(guild: Guild, input: QuickSetupInput, userId: string): Promise<ApplyQuickSetupResult> {
  const current = await currentSettings(guild.id);
  const result = buildApply(current, input, { surface: "discord", userId, now: new Date() });
  if (result.noop) return { ok: true, noop: true };

  // updateSettings deletes keys from what it is given: hand it a copy.
  const saved = await GuildSettingsService.getInstance().updateSettings(guild.id, { ...result.set } as Partial<IGuildSettings>);
  if (!saved) return { ok: false, reason: "db" };

  recordSetupEvent(guild, "setup_applied");
  return { ok: true, noop: false };
}

/**
 * Undo the last quick setup (one level, within 7 days). `editedSince` is true
 * when settings were changed after the apply, so the undo also reverted those
 * edits (the caller says so).
 */
export async function undoQuickSetupForGuild(guild: Guild): Promise<UndoQuickSetupResult> {
  const current = await currentSettings(guild.id);
  const result = buildUndo(current, new Date());
  if (!result.ok) return result;

  const saved = await GuildSettingsService.getInstance().updateSettings(guild.id, { ...result.set } as Partial<IGuildSettings>);
  if (!saved) return { ok: false, reason: "db" };

  recordSetupEvent(guild, "setup_undone");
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
