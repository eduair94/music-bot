/**
 * Quick setup: three presets (Friends, Community, DJs only) that configure a
 * server's permissions and playback settings in one step. Shared by the web
 * wizard (dashboard/src/lib/quick-setup.ts) and the Discord /setup command
 * (services/quickSetup.ts), so both surfaces build exactly the same write.
 *
 * Pure and dependency-free on purpose (like shared/permissions.ts): it is
 * imported from both builds, so no Node-only imports.
 * Contract: docs/superpowers/specs/2026-11-29-onboarding-quick-setup-design.md.
 *
 * Writing contract for callers (`buildApply` / `buildUndo` return a ready
 * `set`):
 *  - pass `set` straight to ONE Mongo `$set` (`findOneAndUpdate`), so a setup
 *    is never half-applied;
 *  - `current` should be the stored settings document with the schema defaults
 *    filled in (a Mongoose doc turned into a plain object, or the defaults).
 *    A key that is absent counts as `null`, and undo writes that `null` back;
 *  - quick setup never reads or writes `stay247` or `fleet.*`.
 */

import {
  GROUPS,
  PERMISSION_LIMITS,
  hasSavedConfig,
  normalizeConfig,
  resolveConfig,
  type Group,
  type GroupMode,
  type LegacySettingsLike,
  type PermissionConfig
} from "./permissions";
import { DEFAULT_MAX_QUEUE_SIZE, OLD_DEFAULT_MAX_QUEUE_SIZE } from "./queueLimits";

// ---------------------------------------------------------------- types

export type PresetId = "friends" | "community" | "djs";
export const PRESET_IDS: readonly PresetId[] = ["friends", "community", "djs"];

/** "keep" leaves `allowedTextChannels` alone, "any" clears it, anything else is a channel id. */
export type TextChannelChoice = "keep" | "any" | string;

export interface QuickSetupInput {
  preset: PresetId;
  /** A role to add to the DJ roles; null adds none (existing ones are always kept). */
  djRoleId: string | null;
  /** A bot locale code or "auto". Passed through as given: callers validate it. */
  language: string;
  textChannel: TextChannelChoice;
}

/** The snapshot stored in `GuildSettings.quickSetup`. */
export interface QuickSetupRecord {
  preset: PresetId;
  surface: "web" | "discord";
  /** ISO timestamp. */
  appliedAt: string;
  appliedBy: string;
  /** Prior value (null when absent) of every key the apply wrote; null once undone. */
  previous: Record<string, unknown> | null;
  /** The values the apply wrote, to tell later edits apart. */
  applied: Record<string, unknown>;
}

/** The stored settings document, or the defaults. */
export type SettingsLike = Record<string, unknown>;

/** How long an apply can be undone: 7 days, one level deep. */
export const UNDO_WINDOW_MS = 604_800_000;

// -------------------------------------------------------------- presets

export interface PresetSettings {
  autoplay: boolean;
  preventDuplicates: boolean;
  maxQueueSize: number;
  /** Seconds, 0 = unlimited. */
  maxSongDuration: number;
  defaultVolume: number;
  autoLeaveEmpty: boolean;
  autoLeaveTimeout: number;
}

export const PRESET_SETTINGS: Record<PresetId, PresetSettings> = {
  friends: {
    autoplay: true,
    preventDuplicates: false,
    maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
    maxSongDuration: 0,
    defaultVolume: 80,
    autoLeaveEmpty: true,
    autoLeaveTimeout: 300
  },
  community: {
    autoplay: false,
    preventDuplicates: true,
    maxQueueSize: 200,
    maxSongDuration: 600,
    defaultVolume: 70,
    autoLeaveEmpty: true,
    autoLeaveTimeout: 300
  },
  djs: {
    autoplay: false,
    preventDuplicates: true,
    maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
    maxSongDuration: 0,
    defaultVolume: 70,
    autoLeaveEmpty: true,
    autoLeaveTimeout: 300
  }
};

/**
 * The GuildSettings model defaults of the keys a preset writes, except
 * autoplay: its default changed (NEW_SERVER_AUTOPLAY), so a stored false is the
 * old default and a stored true the new one, and neither says the server was
 * configured.
 */
const MODEL_DEFAULTS: Omit<PresetSettings, "autoplay"> = {
  preventDuplicates: false,
  maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
  maxSongDuration: 0,
  defaultVolume: 80,
  autoLeaveEmpty: true,
  autoLeaveTimeout: 300
};

type SetupGroup = Exclude<Group, "settings">;

/**
 * Group modes per preset. The `settings` group is never touched.
 * Friends: everything open. Community: adding songs, playback and lyrics stay
 * open, the rest needs a DJ. DJs only: everything needs a DJ except lyrics.
 */
function presetModes(preset: PresetId): Record<SetupGroup, GroupMode> {
  const modes = {} as Record<SetupGroup, GroupMode>;
  for (const group of GROUPS) {
    if (group === "settings") continue;
    if (preset === "friends" || group === "lyrics_view") modes[group] = "everyone";
    else if (group === "play" || group === "playback") modes[group] = preset === "djs" ? "dj" : "everyone";
    else modes[group] = "dj";
  }
  return modes;
}

const PRESET_OPTIONS: Record<PresetId, { requesterCanSkipOwn: boolean; voteSkipEnabled: boolean }> = {
  friends: { requesterCanSkipOwn: true, voteSkipEnabled: false },
  community: { requesterCanSkipOwn: true, voteSkipEnabled: true },
  djs: { requesterCanSkipOwn: false, voteSkipEnabled: false }
};

/** Vote-skip share a preset that turns voting on writes. */
const PRESET_VOTE_SKIP_PERCENTAGE = 50;

// ------------------------------------------------------------- helpers

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Absent and null are the same thing in a settings document. */
const stored = (settings: SettingsLike, key: string): unknown => settings[key] ?? null;

/**
 * A value in the form used to compare stored and written settings. A saved
 * `permissionConfig` is normalized first: it is a Mixed field, so Mongoose's
 * `toObject()` (minimize) drops empty objects such as `instanceChannels: {}`,
 * which would make an identical config look changed.
 */
function comparable(key: string, value: unknown): unknown {
  if (key !== "permissionConfig") return value ?? null;
  return hasSavedConfig({ permissionConfig: value }) ? normalizeConfig(value) : null;
}

const clone = <T>(value: T): T => structuredClone(value);

/** Structural equality, independent of object key order. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as any)[k], (b as any)[k]));
}

const legacyOf = (current: SettingsLike): LegacySettingsLike => current as LegacySettingsLike;

// -------------------------------------------------------- recommendation

/**
 * True when the server has a DJ role id stored (saved ones, or the legacy
 * single role), whether or not that role still exists. Only for callers that
 * have no role lookups; the recommendation and the warnings use `hasLiveDjRole`.
 */
export function hasDjRole(current: SettingsLike): boolean {
  return resolveConfig(legacyOf(current)).djRoles.length > 0;
}

/** What `hasLiveDjRole` needs to know about the server's roles right now. */
export interface LiveRoles {
  /**
   * The server's role ids as they are now (a Set, or a Map such as discord.js
   * `guild.roles.cache`). When the roles could not be read, pass an empty set:
   * no DJ role then counts as live, which leans to Friends, the safe side.
   */
  roleIds: { has(id: string): boolean };
  /** Members per role (`GET /guilds/{id}/roles/member-counts`); null when unknown. A role missing from it is unknown, never 0. */
  counts: Record<string, number> | null;
}

/**
 * Whether the server has a DJ role someone can actually use (a "live" one):
 * one of its DJ roles (saved ones, or the legacy single role) still exists in
 * the server AND, when member counts are known for it, has at least one
 * member. Unknown counts give the role the benefit of the doubt.
 *
 * The one input both surfaces pass to `recommendPreset` and to
 * `setupWarnings` (`currentHasDjRole`), so a deleted or empty DJ role never
 * makes "Use recommended" pick Community (spec §1: it can never lock members
 * out) and still raises the "No DJ role" warning.
 */
export function hasLiveDjRole(current: SettingsLike, roles: LiveRoles): boolean {
  return resolveConfig(legacyOf(current)).djRoles.some((id) => {
    if (!roles.roleIds.has(id)) return false;
    const counts = roles.counts;
    if (!counts || !Object.prototype.hasOwnProperty.call(counts, id)) return true;
    return counts[id] > 0;
  });
}

/**
 * Community only for a server over 30 members that already has a live DJ role
 * (`hasLiveDjRole`); otherwise Friends, so "use recommended" can never lock
 * members out.
 */
export function recommendPreset(memberCount: number, hasDjRole: boolean): PresetId {
  return memberCount > 30 && hasDjRole ? "community" : "friends";
}

/**
 * Whether the server was configured already (so it is not nagged; spec: "any
 * non-default setting"): quick setup ran, rules were saved, a legacy DJ or
 * admin role is set, the language is not "auto", commands or voice are kept
 * to a list of channels, or any setting a preset writes (but autoplay) is off
 * its model default.
 */
export function isSetUp(current: SettingsLike): boolean {
  if (asRecord(current.quickSetup)?.appliedAt) return true;
  if (hasSavedConfig(legacyOf(current))) return true;
  if (current.djRoleId || current.adminRoleId) return true;
  if (typeof current.language === "string" && current.language !== "" && current.language !== "auto") return true;
  for (const key of ["allowedTextChannels", "allowedVoiceChannels"]) {
    const list = current[key];
    if (Array.isArray(list) && list.length > 0) return true;
  }
  return (Object.keys(MODEL_DEFAULTS) as (keyof typeof MODEL_DEFAULTS)[]).some((key) => {
    const value = current[key];
    if (value === undefined || value === null || value === MODEL_DEFAULTS[key]) return false;
    // A document stored before the default moved holds the old one until the bot migrates it.
    return !(key === "maxQueueSize" && value === OLD_DEFAULT_MAX_QUEUE_SIZE);
  });
}

// ------------------------------------------------------------ apply

export type ApplyResult =
  | { noop: true }
  | { noop: false; set: Record<string, unknown>; config: PermissionConfig; changed: string[] };

/**
 * The write for applying a preset on top of `current`.
 *
 * The preset merges into `resolveConfig(current)`: the modes of every group
 * except `settings` and the options are overwritten; `settings`, every
 * allow/deny list and `instanceChannels` are untouched; DJ roles are never
 * removed and the chosen one is appended when absent (skipped when the server
 * is already at the 25 DJ role cap, so the output still passes
 * `parsePermissionConfig`). `djRoleId` and
 * `voteSkipPercentage` follow the configuration, as `savePermissionConfig` does.
 *
 * `set` holds: the preset's settings keys (`defaultVolume` capped at the
 * server's `maxVolume`), `language`, `allowedTextChannels` (only when the
 * choice is not "keep"), `permissionConfig`, `djRoleId`, `voteSkipPercentage`
 * and `quickSetup` (`previous` = prior values of every other key in `set`,
 * `applied` = the written ones). Returns `{ noop: true }` when nothing would
 * change (compared without `quickSetup`), so a double click keeps the first
 * snapshot. `changed` names the keys whose value differs, for the
 * settings-changed event.
 */
export function buildApply(
  current: SettingsLike,
  input: QuickSetupInput,
  meta: { surface: "web" | "discord"; userId: string; now: Date }
): ApplyResult {
  const preset = PRESET_SETTINGS[input.preset];
  const options = PRESET_OPTIONS[input.preset];

  const config = clone(resolveConfig(legacyOf(current)));
  const modes = presetModes(input.preset);
  for (const group of GROUPS) {
    if (group !== "settings") config.groups[group].mode = modes[group];
  }
  config.options.requesterCanSkipOwn = options.requesterCanSkipOwn;
  config.options.aloneIsDj = true;
  config.options.voteSkip.enabled = options.voteSkipEnabled;
  if (options.voteSkipEnabled) config.options.voteSkip.percentage = PRESET_VOTE_SKIP_PERCENTAGE;
  // At the cap the new role is skipped, so the output still passes parsePermissionConfig.
  if (input.djRoleId && !config.djRoles.includes(input.djRoleId) && config.djRoles.length < PERMISSION_LIMITS.djRoles) {
    config.djRoles.push(input.djRoleId);
  }

  const maxVolume = typeof current.maxVolume === "number" && Number.isFinite(current.maxVolume) ? current.maxVolume : 100;

  const set: Record<string, unknown> = {
    autoplay: preset.autoplay,
    preventDuplicates: preset.preventDuplicates,
    maxQueueSize: preset.maxQueueSize,
    maxSongDuration: preset.maxSongDuration,
    defaultVolume: Math.min(preset.defaultVolume, maxVolume),
    autoLeaveEmpty: preset.autoLeaveEmpty,
    autoLeaveTimeout: preset.autoLeaveTimeout,
    language: input.language
  };
  if (input.textChannel === "any") set.allowedTextChannels = [];
  else if (input.textChannel !== "keep") set.allowedTextChannels = [input.textChannel];
  set.permissionConfig = config;
  set.djRoleId = config.djRoles[0] ?? null;
  set.voteSkipPercentage = config.options.voteSkip.percentage;

  const changed = Object.keys(set).filter((key) => !deepEqual(comparable(key, current[key]), comparable(key, set[key])));
  if (changed.length === 0) return { noop: true };

  const previous: Record<string, unknown> = {};
  const applied: Record<string, unknown> = {};
  for (const key of Object.keys(set)) {
    previous[key] = clone(stored(current, key));
    applied[key] = clone(set[key]);
  }
  const record: QuickSetupRecord = {
    preset: input.preset,
    surface: meta.surface,
    appliedAt: meta.now.toISOString(),
    appliedBy: meta.userId,
    previous,
    applied
  };
  set.quickSetup = record;

  return { noop: false, set, config: clone(config), changed };
}

// -------------------------------------------------------------- undo

export type UndoResult =
  | { ok: true; set: Record<string, unknown>; editedSince: boolean }
  | { ok: false; reason: "none" | "expired" };

/**
 * The write for undoing the last quick setup: one `$set` of the snapshot's
 * `previous` values plus the whole `quickSetup` object with `previous: null`
 * (a full object rather than the dotted key `quickSetup.previous`, so it also
 * survives callers that merge `set` into an in-memory cache). One level only:
 * once `previous` is null there is nothing left to undo.
 *
 * `editedSince` is true when any setting differs from what the apply wrote,
 * i.e. the undo also reverts later edits.
 */
export function buildUndo(current: SettingsLike, now: Date): UndoResult {
  const record = asRecord(current.quickSetup);
  const previous = asRecord(record?.previous);
  if (!record || !previous) return { ok: false, reason: "none" };

  const appliedAt = Date.parse(String(record.appliedAt ?? ""));
  if (!Number.isFinite(appliedAt) || now.getTime() - appliedAt > UNDO_WINDOW_MS) return { ok: false, reason: "expired" };

  const applied = asRecord(record.applied) ?? {};
  const editedSince = Object.keys(applied).some((key) => !deepEqual(comparable(key, current[key]), comparable(key, applied[key])));

  return {
    ok: true,
    set: { ...clone(previous), quickSetup: { ...clone(record), previous: null } },
    editedSince
  };
}

// ---------------------------------------------------------- wording

/** One plain-language line of a preset's summary; the bot and the dashboard each render their own copy for it. */
export type SummaryKey =
  | "play.everyone"
  | "play.dj"
  | "skip.everyone"
  | "skip.vote"
  | "skip.dj"
  | "control.everyone"
  | "control.dj"
  | "requesterOwn"
  | "autoplay.on"
  | "autoplay.off"
  | "duplicates.blocked"
  | "songLimit.10min"
  | "aloneIsDj";

/** What members will be able to do under a preset, derived from the same tables `buildApply` uses. */
export function describePreset(preset: PresetId): SummaryKey[] {
  const modes = presetModes(preset);
  const options = PRESET_OPTIONS[preset];
  const settings = PRESET_SETTINGS[preset];
  const lines: SummaryKey[] = [];

  lines.push(modes.play === "everyone" ? "play.everyone" : "play.dj");
  if (modes.skip === "everyone") lines.push("skip.everyone");
  else lines.push(options.voteSkipEnabled ? "skip.vote" : "skip.dj");
  lines.push(modes.volume === "everyone" ? "control.everyone" : "control.dj");
  if (options.requesterCanSkipOwn && modes.skip !== "everyone") lines.push("requesterOwn");
  lines.push(settings.autoplay ? "autoplay.on" : "autoplay.off");
  if (settings.preventDuplicates) lines.push("duplicates.blocked");
  if (settings.maxSongDuration === 600) lines.push("songLimit.10min");
  if (Object.values(modes).includes("dj")) lines.push("aloneIsDj");
  return lines;
}

// --------------------------------------------------------- warnings

export type SetupWarning = "no_dj_role" | "empty_role" | "role_count_unknown";

/**
 * Cautions to show on the summary (a warning, never a block):
 * - `no_dj_role`: a DJ preset with no chosen and no live existing DJ role;
 * - `empty_role`: the chosen role has no members;
 * - `role_count_unknown`: a role was chosen but member counts are unavailable.
 * `currentHasDjRole` is `hasLiveDjRole` (a deleted or empty DJ role does not
 * count). `chosenRoleCount` is null when counts are unavailable (or no role is
 * chosen).
 */
export function setupWarnings(
  input: QuickSetupInput,
  ctx: { currentHasDjRole: boolean; chosenRoleCount: number | null }
): SetupWarning[] {
  const warnings: SetupWarning[] = [];
  if (input.preset !== "friends" && !input.djRoleId && !ctx.currentHasDjRole) warnings.push("no_dj_role");
  if (input.djRoleId) {
    if (ctx.chosenRoleCount === 0) warnings.push("empty_role");
    else if (ctx.chosenRoleCount === null) warnings.push("role_count_unknown");
  }
  return warnings;
}

// ------------------------------------------------------------ summary

/** Keys `diffForSummary` never lists (see there). */
const SUMMARY_SKIP: ReadonlySet<string> = new Set(["permissionConfig", "djRoleId", "voteSkipPercentage", "quickSetup"]);

/**
 * The plain settings an apply would change (key, current value, new value).
 * Left out: `permissionConfig` (summarised by `describePreset`), its legacy
 * mirrors `djRoleId` and `voteSkipPercentage`, and `quickSetup`. A key whose
 * value stays the same, such as an unchanged language, is not listed.
 */
export function diffForSummary(current: SettingsLike, set: Record<string, unknown>): { key: string; before: unknown; after: unknown }[] {
  return Object.keys(set)
    .filter((key) => !SUMMARY_SKIP.has(key))
    .filter((key) => !deepEqual(stored(current, key), set[key]))
    .map((key) => ({ key, before: stored(current, key), after: set[key] }));
}
