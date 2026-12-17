/**
 * Guild tools: what a member can see and do in one of their servers, through
 * the dashboard's own checks and never more.
 *
 * - Every tool resolves the member's access with `deps.resolveAccess`
 *   (membership and roles from Discord via the bot token, never the model).
 * - Player commands go through `deps.previewCommand` / `deps.runCommand`, the
 *   dashboard's command path with its per-command permission rules.
 * - Settings and permission-rule tools check the settings group themselves,
 *   in `prepare` and again in `execute` (the Confirm endpoint runs both).
 *
 * Schemas are shaped for the API's strict-tool limits, which count across
 * every tool in a request (24 optional parameters, 16 union-typed ones):
 * `guildId` is required, with "" meaning the page's server, and settings
 * changes travel as a list of field/value pairs. `parse` also takes the plain
 * `{ field: value }` object, which is what `prepare` signs and the Confirm
 * endpoint parses again.
 *
 * Pure: relative imports only; server modules are type-only.
 */

import type { LivePlaybackState } from "../../../../../shared/fleet";
import { FEATURE_MODULES } from "../../../../../shared/featureModules";
import { MAX_QUEUE_SIZE_SETTING } from "../../../../../shared/queueLimits";
import {
  describeDenial,
  evaluate,
  GROUP_LABELS,
  GROUP_MODES,
  GROUPS,
  isSnowflake,
  parsePermissionConfig,
  PERMISSION_LIMITS,
  type Group,
  type GroupMode,
  type PermissionConfig,
} from "../../../../../shared/permissions";
import { livePosition, trackMs } from "../../dash/format";
import type { GuildAccess } from "../../guild-access";
import { SETTINGS_FIELDS, validateSettingsPatch } from "../../settings-schema";
import { accessErrorResult, botOfflineResult, deniedResult, invalid } from "./errors";
import type { AssistantTool, Prepared, ServerSummary, ToolContext, ToolDeps, ToolResult } from "./types";

// ------------------------------------------------------------------ shared

// Exported for the other tool modules that follow the same conventions (playlists.ts).

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const MISSING_GUILD = "Which server? Use list_my_servers.";
/** Data a tool returns stays under this, so it reaches the model whole (results are cut at 4000 characters). */
const DATA_BUDGET = 3500;
const MAX_SERVERS = 25;
const MAX_QUEUE_ENTRIES = 10;
const MAX_QUEUE_POSITION = 1000;
const MAX_POSITIONS = 100;
export const MAX_QUERY_CHARS = 500;
const MAX_SEEK_SECONDS = 86_400;
const MAX_VOLUME_INPUT = 1000;
const MAX_ROLE_CHARS = 100;
const MAX_VALUE_CHARS = 20_000;
const MAX_URL_CHARS = 2000;

export const GUILD_ID_SCHEMA = {
  type: "string",
  description: 'Server id from the context or from list_my_servers. "" means the server in the context.',
};

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

/** The input as a plain record; anything else reads as empty, so `parse` reports what is missing. */
export function fields(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
}

/** Present and not null (strict schemas leave optional fields out; a null is read as left out). */
export const given = (f: Record<string, unknown>, key: string) => f[key] !== undefined && f[key] !== null;

/**
 * An optional player field that was really filled in. Models also send "" or
 * [] for a field they mean to leave out, so blank text and an empty list read
 * as left out too (as playlists.ts reads an empty `duration`).
 */
function filled(f: Record<string, unknown>, key: string): boolean {
  const v = f[key];
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const quoted = (text: string) => JSON.stringify(text);

/** `guildId` as every guild tool takes it: absent, null or "" means the page's server. */
export function parseGuildId(raw: unknown): Parsed<string | null> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || !isSnowflake(raw)) return fail('guildId must be a server id (17 to 20 digits) or ""');
  return { ok: true, value: raw };
}

function parseInstance(raw: unknown): Parsed<number | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > PERMISSION_LIMITS.maxInstance) {
    return fail(`instance must be a player number from 1 to ${PERMISSION_LIMITS.maxInstance}`);
  }
  return { ok: true, value: raw };
}

/** The first `build(cap)` whose JSON fits `DATA_BUDGET`, trying caps from largest to smallest; the last cap is used regardless. */
export function fitData<T>(caps: readonly number[], build: (cap: number) => T): T {
  let data = build(caps[0]);
  for (const cap of caps.slice(1)) {
    if (JSON.stringify(data).length <= DATA_BUDGET) break;
    data = build(cap);
  }
  return data;
}

// ------------------------------------------------------------------ access

export type AccessOutcome = { ok: true; access: GuildAccess } | { ok: false; result: ToolResult };

/** `accessErrorResult`, plus the sign-in prompt it leaves to its caller. Unknown errors are rethrown to `runTool`. */
export function accessFailure(error: unknown, ctx: ToolContext): ToolResult {
  const result = accessErrorResult(error);
  if (result.error === "sign_in_required") ctx.emit({ type: "signin", reason: "Sign in with Discord again to do that." });
  return result;
}

/** The member's access to the named server, else the page's server; never a server the model makes up a membership for. */
export async function memberAccess(guildId: string | null, ctx: ToolContext, deps: ToolDeps): Promise<AccessOutcome> {
  const id = guildId ?? ctx.currentGuildId;
  if (!id) return { ok: false, result: invalid(MISSING_GUILD) };
  try {
    return { ok: true, access: await deps.resolveAccess(id) };
  } catch (error) {
    return { ok: false, result: accessFailure(error, ctx) };
  }
}

const memberOf = (access: GuildAccess) => ({ id: access.userId, roleIds: access.roleIds, isAdmin: access.isAdmin });

/** null when the member may use the settings group: the check the settings and permissions routes make. */
function settingsDenied(access: GuildAccess): ToolResult | null {
  const result = evaluate(access.config, memberOf(access), "settings");
  return result.ok ? null : deniedResult(describeDenial(result));
}

async function settingsAccess(guildId: string | null, ctx: ToolContext, deps: ToolDeps): Promise<AccessOutcome> {
  const outcome = await memberAccess(guildId, ctx, deps);
  if (!outcome.ok) return outcome;
  const denied = settingsDenied(outcome.access);
  return denied ? { ok: false, result: denied } : outcome;
}

interface GuildOnly {
  guildId: string | null;
}

function parseGuildOnly(input: unknown): Parsed<GuildOnly> {
  const guildId = parseGuildId(fields(input).guildId);
  return guildId.ok ? { ok: true, value: { guildId: guildId.value } } : guildId;
}

const GUILD_ONLY_SCHEMA = {
  type: "object",
  properties: { guildId: GUILD_ID_SCHEMA },
  required: ["guildId"],
  additionalProperties: false,
};

// ------------------------------------------------------------------ list_my_servers

export const listMyServersTool: AssistantTool<Record<string, never>> = {
  name: "list_my_servers",
  kind: "read",
  auth: "session",
  label: "Listing your servers",
  description:
    "The visitor's Discord servers, those with Bypass first (up to 25): id, name, whether Bypass is in it (hasBypass) " +
    "and whether the visitor manages it (canManage). Use it when the context has no server or the visitor means another one.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  parse: () => ({ ok: true, value: {} }),
  async execute(_input, ctx, deps) {
    let servers: ServerSummary[];
    try {
      servers = await deps.listServers();
    } catch (error) {
      return accessFailure(error, ctx);
    }
    const ordered = [...servers.filter((s) => s.hasBypass), ...servers.filter((s) => !s.hasBypass)].slice(0, MAX_SERVERS);
    const data = fitData([60, 32, 16], (cap) => ({
      servers: ordered.map((s) => ({ id: s.id, name: clip(s.name, cap), hasBypass: s.hasBypass, canManage: s.canManage })),
      total: servers.length,
    }));
    if (servers.length === 0) return { ok: true, summary: "The visitor is in no Discord servers Bypass can see.", data };
    const withBypass = servers.filter((s) => s.hasBypass).length;
    const shown = servers.length > MAX_SERVERS ? `; the first ${MAX_SERVERS} are listed` : "";
    return { ok: true, summary: `${plural(servers.length, "server")}, ${withBypass} with Bypass${shown}.`, data };
  },
};

// ------------------------------------------------------------------ get_player

interface PlayerReadInput {
  guildId: string | null;
  instance: number;
}

function nowPlaying(state: LivePlaybackState, now: number) {
  const track = state.currentTrack;
  if (!track) return null;
  const durationMs = trackMs(track);
  return {
    title: clip(track.title, 150),
    author: clip(track.author, 100),
    positionSeconds: Math.floor(livePosition(state, now) / 1000),
    ...(durationMs > 0 ? { durationSeconds: Math.round(durationMs / 1000) } : {}),
    duration: track.duration || "live",
  };
}

export const getPlayerTool: AssistantTool<PlayerReadInput> = {
  name: "get_player",
  kind: "read",
  auth: "session",
  label: "Checking the player",
  description:
    "What a Bypass player is doing in a server: the song playing (title, author, position and duration in seconds), " +
    "volume, loop mode, autoplay, audio filters and the next 10 songs with their 1-based queue positions (1 = next song), plus the queue size.",
  inputSchema: {
    type: "object",
    properties: {
      guildId: GUILD_ID_SCHEMA,
      instance: { type: "integer", description: "Which Bypass player (1 is the main one). Leave out unless the visitor names another." },
    },
    required: ["guildId"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const guildId = parseGuildId(f.guildId);
    if (!guildId.ok) return guildId;
    const instance = parseInstance(f.instance);
    if (!instance.ok) return instance;
    return { ok: true, value: { guildId: guildId.value, instance: instance.value ?? 1 } };
  },
  async execute(input, ctx, deps) {
    const outcome = await memberAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    const state = await deps.readPlayback(access.guildId, input.instance);
    const who = input.instance === 1 ? "Bypass" : `Bypass player ${input.instance}`;
    if (!state?.isConnected) {
      return {
        ok: true,
        summary: `${who} is not in a voice channel in ${quoted(access.guild.name)} right now.`,
        data: { instance: input.instance, isConnected: false },
      };
    }

    const current = nowPlaying(state, Date.now());
    const queueSize = state.queueSize ?? state.queue.length;
    const queue = state.queue.slice(0, MAX_QUEUE_ENTRIES).map((t, i) => ({
      position: i + 1,
      title: clip(t.title, 100),
      author: clip(t.author, 60),
      requestedBy: t.requestedBy?.username ? clip(t.requestedBy.username, 40) : null,
    }));
    const playing = current
      ? `${state.isPaused ? "Paused" : "Playing"} ${quoted(current.title)} by ${quoted(current.author)} (${current.positionSeconds} s of ${current.durationSeconds ?? "a live stream"}${current.durationSeconds ? " s" : ""})`
      : "Nothing is playing";
    return {
      ok: true,
      summary: `${playing}; ${plural(queueSize, "song")} queued.`,
      data: {
        instance: input.instance,
        isConnected: true,
        voiceChannel: state.voiceChannelName ? clip(state.voiceChannelName, 60) : null,
        isPlaying: state.isPlaying,
        isPaused: state.isPaused,
        nowPlaying: current,
        volume: state.volume,
        loop: state.loopMode,
        autoplay: Boolean(state.autoplay),
        filters: state.filters ?? [],
        queue,
        queueSize,
      },
    };
  },
};

// ------------------------------------------------------------------ get_my_permissions

export const getMyPermissionsTool: AssistantTool<GuildOnly> = {
  name: "get_my_permissions",
  kind: "read",
  auth: "session",
  label: "Checking your permissions",
  description:
    "What the server's rules let the visitor do there, per action group (add songs, pause/resume/seek, skip, edit the queue, volume, " +
    "audio effects, loop/autoplay, stop/leave/join, lyrics, server settings), with the reason for each refusal.",
  inputSchema: GUILD_ONLY_SCHEMA,
  parse: parseGuildOnly,
  async execute(input, ctx, deps) {
    const outcome = await memberAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    // Same as GET /me: alone with any Bypass player counts as DJ when the rules say so.
    const aloneWithBot = await deps.aloneWithAnyInstance(access);
    const groups = {} as Record<Group, { ok: boolean; reason?: string }>;
    for (const group of GROUPS) {
      const result = evaluate(access.config, memberOf(access), group, { aloneWithBot });
      groups[group] = result.ok ? { ok: true } : { ok: false, reason: describeDenial(result) };
    }
    const allowed = GROUPS.filter((g) => groups[g].ok).map((g) => GROUP_LABELS[g]);
    const denied = GROUPS.filter((g) => !groups[g].ok).map((g) => GROUP_LABELS[g]);
    const where = `In ${quoted(access.guild.name)}`;
    const summary =
      denied.length === 0
        ? `${where} the visitor may do everything.`
        : `${where} the visitor may: ${allowed.join(", ") || "nothing"}. Not allowed: ${denied.join(", ")} (reasons in data).`;
    return { ok: true, summary, data: { isAdmin: access.isAdmin, inVoice: Boolean(access.voiceChannelId), groups } };
  },
};

// ------------------------------------------------------------------ settings

/** Card and summary wording; the dashboard's settings page labels where it has them. Falls back to the key. */
export const SETTING_LABELS: Readonly<Record<string, string>> = Object.freeze({
  allowedVoiceChannels: "Voice channels",
  allowedTextChannels: "Text channels for commands",
  logChannelId: "Log channel",
  djRoleId: "DJ role",
  adminRoleId: "Admin role",
  defaultVolume: "Default volume",
  maxVolume: "Max volume",
  maxQueueSize: "Queue limit",
  maxSongDuration: "Longest song (seconds)",
  announceNowPlaying: "Announce now playing",
  tips: "Did you know? tips",
  autoLeaveEmpty: "Leave an empty channel",
  autoLeaveTimeout: "Wait before leaving (seconds)",
  preventDuplicates: "Block duplicates",
  voteSkipPercentage: "Votes needed to skip (%)",
  crossfadeSeconds: "Crossfade (seconds)",
  playerChannelId: "Pinned player channel",
  autoplay: "Autoplay",
  blacklistedUsers: "Blocked members",
  blacklistedSongs: "Blocked songs",
  blacklistedAuthors: "Blocked artists",
  blacklistedTitles: "Blocked title words",
  disabledCommands: "Turned-off commands",
  disabledModules: "Turned-off modules",
  language: "Language",
  embedColor: "Message colour",
  permissionConfig: "Permission rules",
});

const settingLabel = (key: string) => SETTING_LABELS[key] ?? key;

type SettingKind = "number" | "flag" | "id" | "text" | "ids" | "texts";

/** How a value the model sends as text is read for each field; the field's validator then has the final word. */
const SETTING_KINDS: Readonly<Record<string, SettingKind>> = Object.freeze({
  allowedVoiceChannels: "ids",
  allowedTextChannels: "ids",
  logChannelId: "id",
  djRoleId: "id",
  adminRoleId: "id",
  defaultVolume: "number",
  maxVolume: "number",
  maxQueueSize: "number",
  maxSongDuration: "number",
  announceNowPlaying: "flag",
  tips: "flag",
  autoLeaveEmpty: "flag",
  autoLeaveTimeout: "number",
  preventDuplicates: "flag",
  voteSkipPercentage: "number",
  crossfadeSeconds: "number",
  playerChannelId: "id",
  autoplay: "flag",
  blacklistedUsers: "ids",
  blacklistedSongs: "texts",
  blacklistedAuthors: "texts",
  blacklistedTitles: "texts",
  disabledCommands: "texts",
  disabledModules: "texts",
  language: "text",
  embedColor: "text",
});

const SETTING_NAMES = Object.keys(SETTINGS_FIELDS);

function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** `"es"` → `es`; anything else unchanged. */
function unquote(text: string): string {
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    const parsed = tryJson(text);
    if (parsed.ok && typeof parsed.value === "string") return parsed.value;
  }
  return text;
}

/**
 * A setting's new value from the text the model sent ("80", "true", "null",
 * "es", '["123…"]'). Unreadable text is passed on as is, so the field's
 * validator explains what it expected.
 */
function decodeValue(kind: SettingKind | undefined, raw: string): unknown {
  const text = raw.trim();
  switch (kind) {
    case "number": {
      const plain = unquote(text);
      return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : text;
    }
    case "flag": {
      const plain = unquote(text).toLowerCase();
      return plain === "true" || plain === "on" ? true : plain === "false" || plain === "off" ? false : text;
    }
    case "id": {
      const plain = unquote(text);
      return plain === "" || plain === "null" || plain === "none" ? null : plain;
    }
    case "text":
      return unquote(text);
    case "ids":
    case "texts": {
      if (text === "") return [];
      // Snowflakes written as bare numbers would lose digits in JSON.parse: quote them first.
      const source = kind === "ids" ? text.replace(/(^|[[,\s])(\d{16,})(?=\s*[,\]]|\s*$)/g, '$1"$2"') : text;
      const parsed = tryJson(source);
      return parsed.ok && Array.isArray(parsed.value) ? parsed.value : text;
    }
    default: {
      const parsed = tryJson(text);
      return parsed.ok ? parsed.value : text;
    }
  }
}

/**
 * `changes` as the model sends it (a list of `{ field, value }`, value as
 * text) or as `prepare` signs it (`{ field: value }`). Keys of the object form
 * are checked by `validateSettingsPatch` (strict) in `prepare`.
 */
function parseChanges(raw: unknown): Parsed<Record<string, unknown>> {
  if (Array.isArray(raw)) {
    if (raw.length === 0) return fail("changes must list at least one setting");
    if (raw.length > SETTING_NAMES.length) return fail(`changes can list at most ${SETTING_NAMES.length} settings`);
    const changes: Record<string, unknown> = {};
    for (const entry of raw) {
      const { field, value } = fields(entry);
      if (typeof field !== "string" || !own(SETTINGS_FIELDS, field)) return fail(`Unknown setting: ${clip(String(field), 40)}`);
      if (typeof value !== "string") return fail(`${field}: value must be text holding the new value`);
      if (value.length > MAX_VALUE_CHARS) return fail(`${field}: value is too long`);
      if (own(changes, field)) return fail(`${field} is listed twice.`);
      changes[field] = decodeValue(SETTING_KINDS[field], value);
    }
    return { ok: true, value: changes };
  }
  if (raw && typeof raw === "object") {
    const keys = Object.keys(raw);
    if (keys.length === 0) return fail("changes must name at least one setting");
    if (keys.length > SETTING_NAMES.length * 2) return fail("changes names too many settings");
    return { ok: true, value: { ...(raw as Record<string, unknown>) } };
  }
  return fail("changes must be a list of { field, value } pairs");
}

const errorsText = (errors: Record<string, string>) =>
  Object.entries(errors)
    .map(([field, error]) => `${field}: ${error}`)
    .join("; ");

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "(none)";
  if (typeof value === "boolean") return value ? "on" : "off";
  return clip(String(value), 80);
}

const SHORT_LIST = 5;
const asList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const isShortList = (list: string[]) => list.length <= SHORT_LIST && list.join(", ").length <= 100;
const showList = (list: string[]) => (list.length === 0 ? "(none)" : isShortList(list) ? list.join(", ") : `${list.length} entries`);

function previewEntries(list: string[]): string {
  const head = list.slice(0, 3).map((entry) => clip(entry, 40));
  return list.length > 3 ? `${head.join(", ")} and ${list.length - 3} more` : head.join(", ");
}

/** Short lists in full; long ones as counts with what was added and removed. */
function listChange(before: string[], after: string[]): string {
  const base = `${showList(before)} → ${showList(after)}`;
  if (isShortList(before) && isShortList(after)) return base;
  const added = after.filter((entry) => !before.includes(entry));
  const removed = before.filter((entry) => !after.includes(entry));
  const parts = [added.length ? `added ${previewEntries(added)}` : "", removed.length ? `removed ${previewEntries(removed)}` : ""].filter(Boolean);
  return parts.length ? `${base} (${parts.join("; ")})` : base;
}

function changeLine(key: string, before: unknown, after: unknown): string {
  const label = settingLabel(key);
  if (Array.isArray(before) || Array.isArray(after)) return `${label}: ${listChange(asList(before), asList(after))}`;
  return `${label}: ${formatValue(before)} → ${formatValue(after)}`;
}

export const getSettingsTool: AssistantTool<GuildOnly> = {
  name: "get_settings",
  kind: "read",
  auth: "session",
  label: "Reading server settings",
  description:
    "The server's Bypass settings the dashboard can change (volume limits, queue limit, longest song, vote-skip share, auto-leave, " +
    "announcements, duplicates, autoplay, DJ/admin role, log channel, allowed channels, block lists, turned-off commands, language, message colour). " +
    "Needs the server-settings permission.",
  inputSchema: GUILD_ONLY_SCHEMA,
  parse: parseGuildOnly,
  async execute(input, ctx, deps) {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    const doc = deps.settingsDocument(access);
    const keys = SETTING_NAMES.filter((key) => doc[key] !== undefined);
    const data = fitData([25, 10, 3, 0], (cap) => {
      const settings: Record<string, unknown> = {};
      const shortened: Record<string, number> = {};
      for (const key of keys) {
        const value = doc[key];
        if (Array.isArray(value) && value.length > cap) {
          settings[key] = value.slice(0, cap);
          shortened[key] = value.length;
        } else {
          settings[key] = value;
        }
      }
      return Object.keys(shortened).length ? { settings, shortened } : { settings };
    });
    const cut = data.shortened ? Object.entries(data.shortened) : [];
    const note = cut.length
      ? ` Some lists are only partly shown (${cut.map(([key, total]) => `${key}: ${total} entries`).join(", ")}); ` +
        `do not rewrite them from this data, send the visitor to /servers/${access.guildId}/settings instead.`
      : "";
    return { ok: true, summary: `Settings of ${quoted(access.guild.name)}.${note}`, data };
  },
};

interface SettingsInput {
  guildId: string | null;
  changes: Record<string, unknown>;
}

export const updateSettingsTool: AssistantTool<SettingsInput> = {
  name: "update_settings",
  kind: "confirm",
  auth: "session",
  label: "Preparing settings change",
  description:
    "Change server settings. Shows the visitor a Confirm card with each change; nothing changes until they press Confirm. Needs the server-settings permission. " +
    "Fields: maxVolume (1-100), defaultVolume (0-100, at most maxVolume), maxQueueSize (1-" + MAX_QUEUE_SIZE_SETTING + "), maxSongDuration (seconds, 0 = no limit), " +
    "voteSkipPercentage (1-100), crossfadeSeconds (0-12, 0 = off), autoLeaveTimeout (30-3600 seconds), autoLeaveEmpty, announceNowPlaying, tips (the Did-you-know clip tips), preventDuplicates, autoplay (true/false), " +
    'language ("auto" or a code like "en", "es", "pt_br"), embedColor ("#RRGGBB"), djRoleId and adminRoleId (role id or null), ' +
    'logChannelId (channel id, "disabled" or null), playerChannelId (text channel id the player panel is pinned to, or null), allowedVoiceChannels, allowedTextChannels and blacklistedUsers (lists of ids), ' +
    "blacklistedSongs, blacklistedAuthors, blacklistedTitles (lists of text), disabledCommands (command names) and disabledModules (feature modules turned off for everyone: " + FEATURE_MODULES.join(", ") + "). " +
    "A list replaces the stored list, so read get_settings first and send the whole new list.",
  inputSchema: {
    type: "object",
    properties: {
      guildId: GUILD_ID_SCHEMA,
      changes: {
        type: "array",
        description: "One entry per setting to change.",
        items: {
          type: "object",
          properties: {
            field: { type: "string", enum: SETTING_NAMES, description: "The setting." },
            value: { type: "string", description: 'The new value as JSON: 80, true, null, "es", "#F8AA2A", ["123456789012345678"].' },
          },
          required: ["field", "value"],
          additionalProperties: false,
        },
      },
    },
    required: ["guildId", "changes"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const guildId = parseGuildId(f.guildId);
    if (!guildId.ok) return guildId;
    const changes = parseChanges(f.changes);
    if (!changes.ok) return changes;
    return { ok: true, value: { guildId: guildId.value, changes: changes.value } };
  },
  async prepare(input, ctx, deps): Promise<Prepared<SettingsInput> | ToolResult> {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    // The same validation PATCH /settings runs, against the same stored document.
    const check = validateSettingsPatch(input.changes, access.settings, { strict: true });
    if (!check.ok) return invalid(errorsText(check.errors));
    const updated = Object.keys(check.updates);
    if (updated.length === 0) return invalid("Nothing would change.");
    // "Before" as the settings page shows it: the stored value, or the default when the server never saved one.
    const current = deps.settingsDocument(access);
    return {
      card: { title: "Change server settings", lines: updated.map((key) => changeLine(key, current[key], check.updates[key])) },
      args: { guildId: access.guildId, changes: input.changes },
    };
  },
  async execute(input, ctx, deps) {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const result = await deps.applySettings(outcome.access, input.changes);
    if (!result.ok) return invalid(errorsText(result.errors));
    if (result.changed.length === 0) return { ok: true, summary: "Nothing changed: the settings already had those values." };
    return { ok: true, summary: `Saved: ${result.changed.map(settingLabel).join(", ")}.` };
  },
};

// ------------------------------------------------------------------ permission rules

const MODE_LABELS: Readonly<Record<GroupMode, string>> = Object.freeze({ everyone: "everyone", dj: "DJs only", admins: "admins only" });

type Role = { id: string; name: string };

const roleName = (roles: Role[], id: string) => clip(roles.find((r) => r.id === id)?.name ?? id, 40);

/** Role names for display, at most `cap` of them; a role that no longer exists shows as its id. */
function roleNames(roles: Role[], ids: string[], cap: number): string[] {
  const names = ids.slice(0, cap).map((id) => roleName(roles, id));
  return ids.length > cap ? [...names, `+${ids.length - cap} more`] : names;
}

const namesLine = (roles: Role[], ids: string[]) => (ids.length ? ids.map((id) => roleName(roles, id)).join(", ") : "(none)");

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

export const getPermissionRulesTool: AssistantTool<GuildOnly> = {
  name: "get_permission_rules",
  kind: "read",
  auth: "session",
  label: "Reading permission rules",
  description:
    "The server's permission rules: for each action group who may use it (everyone, DJs only or admins only) and the roles allowed or denied, " +
    "plus the DJ roles and the vote-skip, requester and alone-with-the-bot options. Needs the server-settings permission.",
  inputSchema: GUILD_ONLY_SCHEMA,
  parse: parseGuildOnly,
  async execute(input, ctx, deps) {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    const config = access.config;
    const roles = await deps.guildRoles(access.guildId);
    const data = fitData([5, 2, 0], (cap) => ({
      djRoles: roleNames(roles, config.djRoles, cap),
      groups: Object.fromEntries(
        GROUPS.map((group) => {
          const rule = config.groups[group];
          return [
            group,
            {
              label: GROUP_LABELS[group],
              mode: MODE_LABELS[rule.mode],
              ...(rule.allowRoles.length ? { allowRoles: roleNames(roles, rule.allowRoles, cap) } : {}),
              ...(rule.denyRoles.length ? { denyRoles: roleNames(roles, rule.denyRoles, cap) } : {}),
              ...(rule.allowUsers.length ? { allowedUserCount: rule.allowUsers.length } : {}),
              ...(rule.denyUsers.length ? { deniedUserCount: rule.denyUsers.length } : {}),
            },
          ];
        }),
      ),
      options: {
        requesterCanSkipOwn: config.options.requesterCanSkipOwn,
        aloneIsDj: config.options.aloneIsDj,
        voteSkip: config.options.voteSkip,
      },
    }));
    const modes = GROUPS.map((group) => `${GROUP_LABELS[group]}: ${MODE_LABELS[config.groups[group].mode]}`).join("; ");
    const dj = config.djRoles.length ? `DJ roles: ${namesLine(roles, config.djRoles)}.` : "No DJ role is set.";
    return { ok: true, summary: `Rules in ${quoted(access.guild.name)}: ${modes}. ${dj}`, data };
  },
};

interface RuleInput {
  guildId: string | null;
  group: Group;
  mode?: GroupMode;
  allowRoles?: string[];
  denyRoles?: string[];
}

function parseRoleList(raw: unknown, name: string): Parsed<string[] | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!Array.isArray(raw)) return fail(`${name} must be a list of role names or ids`);
  if (raw.length > PERMISSION_LIMITS.list) return fail(`${name} can hold at most ${PERMISSION_LIMITS.list} roles`);
  const list: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") return fail(`${name} must be a list of role names or ids`);
    const text = entry.trim();
    if (text.length === 0 || text.length > MAX_ROLE_CHARS) return fail(`Each entry of ${name} must be 1 to ${MAX_ROLE_CHARS} characters`);
    list.push(text);
  }
  return { ok: true, value: list };
}

/** Role names or ids to ids, refusing anything unknown or ambiguous rather than guessing. */
function resolveRoles(entries: string[], roles: Role[]): { ok: true; ids: string[] } | { ok: false; result: ToolResult } {
  const ids: string[] = [];
  for (const entry of entries) {
    const bare = entry.replace(/^@/, "");
    let matches = roles.filter((r) => r.id === bare);
    if (matches.length === 0) matches = roles.filter((r) => r.name === entry || r.name === bare);
    if (matches.length === 0) matches = roles.filter((r) => r.name.toLowerCase() === bare.toLowerCase());
    if (matches.length === 0) return { ok: false, result: invalid(`Unknown role: ${entry}`) };
    if (matches.length > 1) return { ok: false, result: invalid(`Several roles are called ${entry}; use the role id.`) };
    if (!ids.includes(matches[0].id)) ids.push(matches[0].id);
  }
  return { ok: true, ids };
}

type RulePlan = { ok: true; config: PermissionConfig; args: RuleInput; lines: string[] } | { ok: false; result: ToolResult };

/**
 * The configuration after the change, validated like PUT /permissions, and
 * the card lines. Built from the rules in force now, so `execute` (after
 * Confirm) applies the change to whatever the rules are at that moment.
 */
async function planRule(input: RuleInput, access: GuildAccess, deps: ToolDeps): Promise<RulePlan> {
  const current = access.config;
  const rule = current.groups[input.group];
  const roles = input.allowRoles || input.denyRoles ? await deps.guildRoles(access.guildId) : [];

  let allowRoles = rule.allowRoles;
  let denyRoles = rule.denyRoles;
  if (input.allowRoles) {
    const resolved = resolveRoles(input.allowRoles, roles);
    if (!resolved.ok) return resolved;
    allowRoles = resolved.ids;
  }
  if (input.denyRoles) {
    const resolved = resolveRoles(input.denyRoles, roles);
    if (!resolved.ok) return resolved;
    denyRoles = resolved.ids;
  }
  const mode = input.mode ?? rule.mode;

  const parsed = parsePermissionConfig({ ...current, groups: { ...current.groups, [input.group]: { ...rule, mode, allowRoles, denyRoles } } });
  if (!parsed.ok) return { ok: false, result: invalid(`${parsed.path}: ${parsed.error}`) };

  const lines: string[] = [];
  if (mode !== rule.mode) lines.push(`${GROUP_LABELS[input.group]}: ${MODE_LABELS[rule.mode]} → ${MODE_LABELS[mode]}`);
  if (!sameSet(allowRoles, rule.allowRoles)) lines.push(`Allowed roles: ${namesLine(roles, rule.allowRoles)} → ${namesLine(roles, allowRoles)}`);
  if (!sameSet(denyRoles, rule.denyRoles)) lines.push(`Denied roles: ${namesLine(roles, rule.denyRoles)} → ${namesLine(roles, denyRoles)}`);
  if (lines.length === 0) return { ok: false, result: invalid("Nothing would change.") };
  if (mode === "dj" && current.djRoles.length === 0) lines.push("No DJ role is set, so only admins will pass.");

  return {
    ok: true,
    config: parsed.config,
    lines,
    // Resolved ids, so a role renamed before Confirm still means the same role.
    args: {
      guildId: access.guildId,
      group: input.group,
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.allowRoles ? { allowRoles } : {}),
      ...(input.denyRoles ? { denyRoles } : {}),
    },
  };
}

export const setPermissionRuleTool: AssistantTool<RuleInput> = {
  name: "set_permission_rule",
  kind: "confirm",
  auth: "session",
  label: "Preparing rule change",
  description:
    "Change who may use one action group: mode (everyone, dj = DJ roles only, admins = admins only) and/or the roles always allowed (allowRoles) " +
    "or always denied (denyRoles), by role name or id. A role list replaces that group's list; leave it out to keep it. " +
    "Shows a Confirm card; nothing changes until the visitor presses Confirm. Needs the server-settings permission.",
  inputSchema: {
    type: "object",
    properties: {
      guildId: GUILD_ID_SCHEMA,
      group: {
        type: "string",
        enum: [...GROUPS],
        description:
          "play = add songs; playback = pause, resume, seek, previous; skip; queue = edit the queue; volume; effects = audio effects; " +
          "loop_autoplay; stop_leave = stop, leave, join; lyrics_view; settings = server settings.",
      },
      mode: { type: "string", enum: [...GROUP_MODES], description: "Who may use the group. Leave out to keep it." },
      allowRoles: { type: "array", items: { type: "string" }, description: "Roles always allowed, by name or id. Replaces the list." },
      denyRoles: { type: "array", items: { type: "string" }, description: "Roles always denied, by name or id. Replaces the list." },
    },
    required: ["guildId", "group"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const guildId = parseGuildId(f.guildId);
    if (!guildId.ok) return guildId;
    if (typeof f.group !== "string" || !(GROUPS as readonly string[]).includes(f.group)) return fail(`group must be one of ${GROUPS.join(", ")}`);
    const value: RuleInput = { guildId: guildId.value, group: f.group as Group };
    if (given(f, "mode")) {
      if (typeof f.mode !== "string" || !(GROUP_MODES as readonly string[]).includes(f.mode)) return fail(`mode must be one of ${GROUP_MODES.join(", ")}`);
      value.mode = f.mode as GroupMode;
    }
    const allow = parseRoleList(f.allowRoles, "allowRoles");
    if (!allow.ok) return allow;
    const deny = parseRoleList(f.denyRoles, "denyRoles");
    if (!deny.ok) return deny;
    if (allow.value) value.allowRoles = allow.value;
    if (deny.value) value.denyRoles = deny.value;
    if (!value.mode && !value.allowRoles && !value.denyRoles) return fail("Give a mode, allowRoles or denyRoles to change.");
    return { ok: true, value };
  },
  async prepare(input, ctx, deps): Promise<Prepared<RuleInput> | ToolResult> {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const plan = await planRule(input, outcome.access, deps);
    if (!plan.ok) return plan.result;
    return { card: { title: `${GROUP_LABELS[input.group]} rule`, lines: plan.lines }, args: plan.args };
  },
  async execute(input, ctx, deps) {
    const outcome = await settingsAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const plan = await planRule(input, outcome.access, deps);
    if (!plan.ok) return plan.result;
    await deps.savePermissionConfig(outcome.access, plan.config);
    return { ok: true, summary: `Saved the ${GROUP_LABELS[input.group]} rule.` };
  },
};

// ------------------------------------------------------------------ player

const PLAYER_COMMANDS = [
  "play",
  "pause",
  "resume",
  "skip",
  "previous",
  "volume",
  "seek",
  "shuffle",
  "loop",
  "autoplay",
  "filter",
  "move",
  "skipto",
  "join",
  "remove",
  "stop",
  "clear",
  "leave",
] as const;
type PlayerCommand = (typeof PLAYER_COMMANDS)[number];

const LOOP_MODES = ["off", "track", "queue"] as const;
type LoopMode = (typeof LOOP_MODES)[number];

interface PlayerInput {
  guildId: string | null;
  command: PlayerCommand;
  query?: string;
  volume?: number;
  seekSeconds?: number;
  position?: number;
  positions?: number[];
  from?: number;
  to?: number;
  loopMode?: LoopMode;
  enabled?: boolean;
  effect?: string;
  instance?: number;
  /**
   * Parse-only, never in the schema: the URL of the song at each of
   * `positions` when the Confirm card was made. `prepare` fills it in and it
   * is signed with the card, so Confirm removes the songs the card named.
   */
  trackUrls?: string[];
}

const isQueuePosition = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_QUEUE_POSITION;
const isNumberIn = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** What each command cannot run without, checked before anything is looked up. */
const NEEDS: Partial<Record<PlayerCommand, [check: (i: PlayerInput) => boolean, what: string]>> = {
  play: [(i) => i.query !== undefined, "a query (song name, artist or link)"],
  volume: [(i) => i.volume !== undefined, "a volume from 0 to 100"],
  seek: [(i) => i.seekSeconds !== undefined, "seekSeconds"],
  loop: [(i) => i.loopMode !== undefined, "a loopMode (off, track or queue)"],
  autoplay: [(i) => i.enabled !== undefined, "enabled (true or false)"],
  filter: [(i) => i.effect !== undefined && i.enabled !== undefined, "an effect and enabled (true or false)"],
  move: [(i) => i.from !== undefined && i.to !== undefined, "from and to (queue positions)"],
  skipto: [(i) => i.position !== undefined, "a queue position"],
  remove: [(i) => i.position !== undefined || i.positions !== undefined, "positions (1 = next song)"],
};

function parsePlayer(input: unknown): Parsed<PlayerInput> {
  const f = fields(input);
  const guildId = parseGuildId(f.guildId);
  if (!guildId.ok) return guildId;
  if (typeof f.command !== "string" || !(PLAYER_COMMANDS as readonly string[]).includes(f.command)) {
    return fail(`command must be one of ${PLAYER_COMMANDS.join(", ")}`);
  }
  const value: PlayerInput = { guildId: guildId.value, command: f.command as PlayerCommand };

  if (filled(f, "query")) {
    const query = typeof f.query === "string" ? f.query.trim() : "";
    if (query.length === 0 || query.length > MAX_QUERY_CHARS) return fail(`query must be 1 to ${MAX_QUERY_CHARS} characters`);
    value.query = query;
  }
  if (filled(f, "volume")) {
    // The server clamps to the server's max volume and rounds, as it does for the dashboard.
    if (!isNumberIn(f.volume, 0, MAX_VOLUME_INPUT)) return fail(`volume must be a number from 0 to ${MAX_VOLUME_INPUT} (the server caps it at its max volume)`);
    value.volume = f.volume;
  }
  if (filled(f, "seekSeconds")) {
    if (!isNumberIn(f.seekSeconds, 0, MAX_SEEK_SECONDS)) return fail("seekSeconds must be a number of seconds, 0 or more");
    value.seekSeconds = f.seekSeconds;
  }
  for (const key of ["position", "from", "to"] as const) {
    if (!filled(f, key)) continue;
    const v = f[key];
    if (!isQueuePosition(v)) return fail(`${key} must be a queue position (1 = next song)`);
    value[key] = v;
  }
  if (filled(f, "positions")) {
    const list = f.positions;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_POSITIONS || !list.every(isQueuePosition)) {
      return fail(`positions must be 1 to ${MAX_POSITIONS} queue positions (1 = next song)`);
    }
    value.positions = [...new Set(list as number[])];
  }
  if (given(f, "trackUrls")) {
    const urls = f.trackUrls;
    const aligned =
      value.command === "remove" &&
      value.positions !== undefined &&
      (f.positions as unknown[]).length === value.positions.length &&
      Array.isArray(urls) &&
      urls.length === value.positions.length &&
      urls.every((url) => typeof url === "string" && url.length > 0 && url.length <= MAX_URL_CHARS);
    if (!aligned) return fail("trackUrls must give one song URL per remove position");
    value.trackUrls = urls as string[];
  }
  if (filled(f, "loopMode")) {
    if (typeof f.loopMode !== "string" || !(LOOP_MODES as readonly string[]).includes(f.loopMode)) return fail("loopMode must be off, track or queue");
    value.loopMode = f.loopMode as LoopMode;
  }
  if (filled(f, "enabled")) {
    if (typeof f.enabled !== "boolean") return fail("enabled must be true or false");
    value.enabled = f.enabled;
  }
  if (filled(f, "effect")) {
    if (typeof f.effect !== "string" || !/^[a-z0-9_]{1,32}$/i.test(f.effect.trim())) return fail("effect must be an effect name like nightcore");
    value.effect = f.effect.trim();
  }
  const instance = parseInstance(filled(f, "instance") ? f.instance : undefined);
  if (!instance.ok) return instance;
  if (instance.value !== undefined) value.instance = instance.value;

  const need = NEEDS[value.command];
  if (need && !need[0](value)) return fail(`${value.command} needs ${need[1]}`);
  return { ok: true, value };
}

/** The queue positions a remove targets: `positions` when given, else the single `position`. */
const removeTargets = (input: PlayerInput): number[] => input.positions ?? (input.position !== undefined ? [input.position] : []);

const CONFIRM_COMMANDS: ReadonlySet<PlayerCommand> = new Set(["stop", "clear", "leave"]);

const isMultiRemove = (input: PlayerInput) => input.command === "remove" && removeTargets(input).length > 1;

const QUEUE_MOVED = "The queue moved; ask again.";

/** The live queue's song URL at each position, or null when any of them is unknown. */
function queueUrls(state: LivePlaybackState | null, positions: number[]): string[] | null {
  if (!state) return null;
  const urls = positions.map((p) => state.queue?.[p - 1]?.url ?? "");
  return urls.every(Boolean) ? urls : null;
}

/**
 * Positions count from the next song, so they all shift when a song ends.
 * A multi-remove runs only while the live queue still holds the signed songs
 * at the signed positions; otherwise (or when the queue cannot be read) it is
 * refused rather than removing songs the card did not name.
 */
function queueMoved(input: PlayerInput, state: LivePlaybackState | null): ToolResult | null {
  const urls = queueUrls(state, removeTargets(input));
  const signed = input.trackUrls;
  if (!signed || !urls || urls.some((url, i) => url !== signed[i])) return invalid(QUEUE_MOVED);
  return null;
}

/**
 * The command bus params, as the dashboard's player sends them: only the
 * command's own fields, seek in milliseconds, the effect as `name`, and join
 * to the member's own voice channel.
 */
function busParams(input: PlayerInput, access: GuildAccess): { ok: true; params: Record<string, unknown> } | { ok: false; result: ToolResult } {
  const params = (p: Record<string, unknown>) => ({ ok: true as const, params: p });
  switch (input.command) {
    case "play":
      return params({ query: input.query });
    case "volume":
      return params({ volume: input.volume });
    case "seek":
      return params({ position: Math.round((input.seekSeconds ?? 0) * 1000) });
    case "loop":
      return params({ loopMode: input.loopMode });
    case "autoplay":
      return params({ enabled: input.enabled });
    case "filter":
      return params({ name: input.effect, enabled: input.enabled });
    case "move":
      return params({ from: input.from, to: input.to });
    case "skipto":
      return params({ position: input.position });
    case "remove": {
      const targets = removeTargets(input);
      return params(targets.length === 1 ? { position: targets[0] } : { positions: targets });
    }
    case "join":
      return access.voiceChannelId ? params({ voiceChannelId: access.voiceChannelId }) : { ok: false, result: invalid("Join a voice channel in Discord first.") };
    default:
      return params({});
  }
}

function confirmCard(input: PlayerInput, state: LivePlaybackState | null): { card: Prepared<PlayerInput>["card"] } | { result: ToolResult } {
  const queueSize = state?.queueSize ?? 0;
  const songs = plural(queueSize, "song");
  // An unread queue has no count worth showing: "(0 songs)" would understate what stop and clear remove.
  const count = state ? ` (${songs})` : "";
  switch (input.command) {
    case "stop":
      return { card: { title: `Stop and clear the queue${count}`, lines: [] } };
    case "clear":
      return { card: { title: `Clear the queue${count}`, lines: [] } };
    case "leave":
      return { card: { title: "Disconnect Bypass from voice", lines: [] } };
    default: {
      const targets = removeTargets(input);
      const past = state ? targets.find((p) => p > queueSize) : undefined;
      if (past !== undefined) return { result: invalid(`Position ${past} is past the end of the queue (${songs}).`) };
      const lines = targets.slice(0, 10).map((p) => {
        const track = state?.queue?.[p - 1];
        return track ? `${p}. ${clip(track.title, 80)} by ${clip(track.author, 60)}` : `${p}. a song further down the queue`;
      });
      if (targets.length > 10) lines.push(`…and ${targets.length - 10} more`);
      return { card: { title: `Remove ${plural(targets.length, "song")} from the queue`, lines } };
    }
  }
}

export const playerTool: AssistantTool<PlayerInput> = {
  name: "player",
  kind: "act",
  auth: "session",
  label: "Controlling the player",
  description:
    "Control the music in a server with the visitor's own permissions. Commands: play (query: song name, artist or link), pause, resume, skip, " +
    "previous, volume (volume 0-100), seek (seekSeconds into the current song), shuffle, loop (loopMode), autoplay (enabled), " +
    "filter (effect + enabled; effects: bassboost, nightcore, vaporwave, 8d, lofi, karaoke, tremolo, vibrato, reverse, pulsator, haas, surrounding, distortion, clear), " +
    "move (from, to), skipto (position), join (Bypass joins the visitor's voice channel), remove (positions), stop (stops and clears the queue), " +
    "clear (empties the queue), leave. Queue positions are 1-based as get_player shows them (1 = next song). " +
    "stop, clear, leave and removing more than one song show a Confirm card instead of running.",
  inputSchema: {
    type: "object",
    properties: {
      guildId: GUILD_ID_SCHEMA,
      command: { type: "string", enum: [...PLAYER_COMMANDS], description: "What to do." },
      query: { type: "string", description: "play: song name, artist or link." },
      volume: { type: "integer", description: "volume: 0 to 100." },
      seekSeconds: { type: "integer", description: "seek: seconds from the start of the current song." },
      position: { type: "integer", description: "skipto: queue position (1 = next song)." },
      positions: { type: "array", items: { type: "integer" }, description: "remove: queue positions (1 = next song)." },
      from: { type: "integer", description: "move: the song's queue position now." },
      to: { type: "integer", description: "move: its new queue position." },
      loopMode: { type: "string", enum: [...LOOP_MODES], description: "loop: off, track (repeat the song) or queue." },
      enabled: { type: "boolean", description: "autoplay or filter: true to turn on, false to turn off." },
      effect: { type: "string", description: "filter: the effect name." },
      instance: { type: "integer", description: "Which Bypass player (1, 2, ...). Leave out unless the visitor names one." },
    },
    required: ["guildId", "command"],
    additionalProperties: false,
  },
  timeoutMs: (input) => (input.command === "play" ? 20_000 : 8_000),
  parse: parsePlayer,
  needsConfirm: (input) => CONFIRM_COMMANDS.has(input.command) || isMultiRemove(input),
  async prepare(input, ctx, deps): Promise<Prepared<PlayerInput> | ToolResult> {
    const outcome = await memberAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    const built = busParams(input, access);
    if (!built.ok) return built.result;
    // The dashboard's own checks, nothing queued: params and the server's rule for this command.
    const plan = await deps.previewCommand(access, input.command, built.params, input.instance);
    if (!plan.ok) return plan.status === 403 ? deniedResult(plan.reason) : invalid(plan.message);
    const state = await deps.readPlayback(access.guildId, input.instance ?? 1).catch(() => null);
    // Run again on Confirm with the signed URLs: the songs must still be where the card said.
    if (isMultiRemove(input) && input.trackUrls) {
      const moved = queueMoved(input, state);
      if (moved) return moved;
    }
    const shown = confirmCard(input, state);
    if ("result" in shown) return shown.result;
    // The resolved server is signed, so Confirm acts on this server whatever page the visitor is on by then.
    const args: PlayerInput = { ...input, guildId: access.guildId };
    if (isMultiRemove(input) && !input.trackUrls) {
      if (!state) return invalid("Bypass's queue cannot be read right now; try again in a moment.");
      const urls = queueUrls(state, removeTargets(input));
      if (!urls) {
        const visible = state.queue.length;
        return removeTargets(input).some((p) => p > visible)
          ? invalid(`Only the first ${plural(visible, "song")} in the queue can be removed from here.`)
          : invalid("Those songs cannot be removed from here; use the player page.");
      }
      args.trackUrls = urls;
    }
    return { card: shown.card, args };
  },
  async execute(input, ctx, deps) {
    const outcome = await memberAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const { access } = outcome;
    const built = busParams(input, access);
    if (!built.ok) return built.result;
    if (isMultiRemove(input)) {
      // Checked here too, right before the command, so a multi-remove never runs on unverified positions.
      const state = await deps.readPlayback(access.guildId, input.instance ?? 1).catch(() => null);
      const moved = queueMoved(input, state);
      if (moved) return moved;
    }
    const result = await deps.runCommand(access, input.command, built.params, input.instance);
    // "Command queued" means the bot never answered: the command may run late or never, so it is not a success.
    if (result.queued) return botOfflineResult();
    if (!result.ok) {
      return result.status === 403 ? deniedResult(result.reason || result.message) : { ok: false, error: "failed", summary: result.message };
    }
    return result.data === undefined ? { ok: true, summary: result.message } : { ok: true, summary: result.message, data: result.data };
  },
};

export const GUILD_TOOLS: readonly AssistantTool[] = [
  listMyServersTool,
  getPlayerTool,
  getMyPermissionsTool,
  getSettingsTool,
  getPermissionRulesTool,
  playerTool,
  updateSettingsTool,
  setPermissionRuleTool,
];
