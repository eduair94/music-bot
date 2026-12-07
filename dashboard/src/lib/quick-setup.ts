import "server-only";
import { STORED_WITHOUT_KEY } from "../../../shared/newServerDefaults";
import { resolveConfig } from "../../../shared/permissions";
import {
  PRESET_IDS,
  UNDO_WINDOW_MS,
  buildApply,
  buildUndo,
  diffForSummary,
  hasDjRole,
  hasLiveDjRole,
  isSetUp,
  recommendPreset,
  type PresetId,
  type QuickSetupInput,
  type QuickSetupRecord,
  type SettingsLike
} from "../../../shared/quickSetup";
import { LANGUAGES } from "../components/fest/settings/model";
import { fetchBotPostableTextChannels, fetchGuildRoles, fetchRoleMemberCounts } from "./discord";
import { checkGroup, type GuildAccess } from "./guild-access";
import { summarizeChanges, writeGuildAudit } from "./guild-audit";
import { summarizePermissionChange } from "./guild-settings";
import { GuildSettingsModel } from "./models/GuildSettings";
import { connectToDatabase } from "./mongodb";
import { getBotGuildData } from "./redis";
import { publishSettingsChanged } from "./settings-bus";

/**
 * Quick setup from the dashboard: read what the wizard needs (GET /setup),
 * validate its answer, then apply or undo it with ONE write each.
 *
 * The preset logic lives in shared/quickSetup.ts (also used by the bot's
 * /setup); this module only supplies the stored document, the Discord lookups
 * and the side effects (settings bus, audit). It never reads or writes
 * `stay247` or `fleet.*`.
 */

type Doc = Record<string, unknown>;

// ---------------------------------------------------------------- types

export interface SetupRole {
  id: string;
  name: string;
  color: number;
  /** Members holding the role; null when Discord cannot say (never 0 for "unknown"). */
  count: number | null;
}

export interface SetupChannel {
  id: string;
  name: string;
  parentName: string | null;
}

/**
 * What GET /setup tells the wizard, the checklist and Settings. Any member may
 * read it, but the Discord-backed parts (roles with their counts, the channels
 * Bypass can post in, `liveDjRole`) are only looked up for members who can
 * apply: everyone else sees a read-only screen, so they get empty lists and
 * cost no Discord call (the channel list would otherwise name private channels
 * they cannot see).
 */
export interface SetupState {
  /** The server was configured already (so it is not nagged). */
  setUp: boolean;
  /** The member may apply: the `settings` permission group lets them. */
  canApply: boolean;
  /**
   * The last quick setup, without its snapshot. `undone`: it was undone since
   * (its values are no longer the server's).
   */
  quickSetup: (Omit<QuickSetupRecord, "previous" | "applied"> & { undoUntil: string | null; editedSince: boolean; undone: boolean }) | null;
  /**
   * Community only above 30 members with a live DJ role (`liveDjRole`), else
   * Friends. For members who cannot apply (no role lookups) it goes by the
   * stored DJ roles alone; they only see it as Settings' read-only hints.
   */
  recommendedPreset: PresetId;
  /**
   * The server has a DJ role that still exists and, when counts are known, has
   * members (shared `hasLiveDjRole`): what the summary's "No DJ role" warning
   * checks. Always false for members who cannot apply.
   */
  liveDjRole: boolean;
  /** Approximate members, from the bot's own guild record; null when unknown. */
  memberCount: number | null;
  /** Roles that can be chosen as DJ role (no @everyone, no managed roles), top of the list first. Empty for members who cannot apply. */
  roles: SetupRole[];
  /** False when member counts could not be read (or were not looked up): every role count is then null. */
  countsAvailable: boolean;
  /** Text channels the bot can post in. May be empty: then only "keep" and "any" are offered. Empty for members who cannot apply. */
  textChannels: SetupChannel[];
  current: { language: string; djRoles: string[]; allowedTextChannels: string[] };
  /**
   * The settings document with the schema defaults filled in: exactly what
   * applyQuickSetup compares against, so the wizard's before -> after preview
   * matches the write. Only for members who can apply (GET /settings is
   * settings-group gated, so it is never shown to anyone else); null otherwise.
   */
  base: Doc | null;
}

/** What a request may choose: the ids and codes the wizard was offered. */
export interface SetupParseContext {
  roleIds: Set<string>;
  postableChannelIds: Set<string>;
  languages: Set<string>;
}

// -------------------------------------------------------------- helpers

/**
 * A stored settings document with the schema defaults filled in, as a plain
 * object (what shared/quickSetup expects). A key a stored document lacks
 * means what the bot reads there (STORED_WITHOUT_KEY), not a new server's default.
 */
function withSchemaDefaults(guildId: string, stored: Doc | null | undefined): SettingsLike {
  const defaults = new GuildSettingsModel({ guildId }).toObject() as Doc;
  const current: Doc = { ...defaults, ...(stored ? STORED_WITHOUT_KEY : {}), ...(stored ?? {}) };
  delete current._id;
  delete current.__v;
  return current;
}

/** The member's server's stored document with the schema defaults filled in. */
function currentSettings(access: GuildAccess): SettingsLike {
  return withSchemaDefaults(access.guildId, access.settings);
}

/** Drop what the client never needs. */
function serialize(doc: Doc): Doc {
  const rest = { ...doc };
  delete rest.__v;
  return rest;
}

const isPlainObject = (value: unknown): value is Doc => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The stored record when it is well formed, else null. */
function readRecord(current: SettingsLike): QuickSetupRecord | null {
  const record = current.quickSetup;
  if (!isPlainObject(record)) return null;
  if (!PRESET_IDS.includes(record.preset as PresetId)) return null;
  if (record.surface !== "web" && record.surface !== "discord") return null;
  if (typeof record.appliedAt !== "string" || typeof record.appliedBy !== "string") return null;
  return record as unknown as QuickSetupRecord;
}

type GuildRole = Awaited<ReturnType<typeof fetchGuildRoles>>[number];

/** Every role of the server, or none when Discord can't say (then no DJ role counts as live: Friends, the safe side). */
async function readRoles(guildId: string): Promise<GuildRole[]> {
  try {
    return await fetchGuildRoles(guildId);
  } catch (error) {
    console.warn("[quick-setup] Could not list roles:", (error as Error)?.message ?? error);
    return [];
  }
}

/** Roles the DJ picker offers: never @everyone (id = server id) or a role an app manages; highest first. */
function assignable(roles: GuildRole[], guildId: string): { id: string; name: string; color: number }[] {
  return roles
    .filter((role) => role.id !== guildId && !role.managed)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({ id: role.id, name: role.name, color: role.color }));
}

async function readMemberCount(guildId: string): Promise<number | null> {
  const count = (await getBotGuildData(guildId))?.memberCount;
  return typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : null;
}

/** The language codes the wizard offers; `stored` is also allowed, so keeping the current value never fails. */
export function setupLanguages(stored?: unknown): Set<string> {
  const languages = new Set<string>(["auto", ...LANGUAGES.map((language) => language.code)]);
  if (typeof stored === "string" && stored) languages.add(stored);
  return languages;
}

/** The ids and codes a POST may choose for this server (roles and channels as the wizard was offered them). */
export async function setupParseContext(access: GuildAccess): Promise<SetupParseContext> {
  const [roles, channels] = await Promise.all([readRoles(access.guildId), fetchBotPostableTextChannels(access.guildId)]);
  const stored = currentSettings(access).language;
  return {
    roleIds: new Set(assignable(roles, access.guildId).map((role) => role.id)),
    postableChannelIds: new Set(channels.map((channel) => channel.id)),
    languages: setupLanguages(stored)
  };
}

// ---------------------------------------------------------------- parse

/**
 * Validate the body of POST /setup. `djRoleId` defaults to none and
 * `textChannel` to "keep"; `preset` and `language` are required (the wizard
 * always sends the current language, so "use recommended" never changes it).
 */
export function parseSetupBody(body: unknown, ctx: SetupParseContext): { ok: true; input: QuickSetupInput } | { ok: false; error: string } {
  if (!isPlainObject(body)) return { ok: false, error: "Expected an object" };

  const preset = body.preset;
  if (typeof preset !== "string" || !PRESET_IDS.includes(preset as PresetId)) return { ok: false, error: "Unknown preset" };

  const role = body.djRoleId ?? null;
  if (role !== null && (typeof role !== "string" || !ctx.roleIds.has(role))) return { ok: false, error: "That role is not available in this server" };

  const language = body.language;
  if (typeof language !== "string" || !ctx.languages.has(language)) return { ok: false, error: "Unknown language" };

  const channel = body.textChannel ?? "keep";
  if (channel !== "keep" && channel !== "any" && (typeof channel !== "string" || !ctx.postableChannelIds.has(channel))) {
    return { ok: false, error: "That channel is not available: Bypass cannot post there" };
  }

  return { ok: true, input: { preset: preset as PresetId, djRoleId: role, language, textChannel: channel } };
}

// ---------------------------------------------------------------- state

/** The Discord lookups the wizard needs: every role, their member counts, the channels Bypass can post in. */
async function readDiscordLookups(guildId: string) {
  const [roles, counts, textChannels] = await Promise.all([
    readRoles(guildId),
    fetchRoleMemberCounts(guildId),
    fetchBotPostableTextChannels(guildId)
  ]);
  return { roles, counts, textChannels };
}

/**
 * Everything the wizard, the checklist and Settings need to know about this
 * server. Any member may read it; the Discord lookups (and what they reveal)
 * are only for members who can apply (see SetupState).
 */
export async function readSetupState(access: GuildAccess, now: Date = new Date()): Promise<SetupState> {
  const current = currentSettings(access);
  const canApply = checkGroup(access, "settings").ok;
  const [lookups, memberCount] = await Promise.all([
    canApply ? readDiscordLookups(access.guildId) : Promise.resolve(null),
    readMemberCount(access.guildId)
  ]);
  const counts = lookups?.counts ?? null;

  // A role missing from the counts is unknown, not empty.
  const countOf = (id: string): number | null => (counts && Object.hasOwn(counts, id) ? counts[id] : null);
  const liveDjRole = lookups ? hasLiveDjRole(current, { roleIds: new Set(lookups.roles.map((role) => role.id)), counts }) : false;

  let quickSetup: SetupState["quickSetup"] = null;
  const record = readRecord(current);
  if (record) {
    const undo = buildUndo(current, now);
    quickSetup = {
      preset: record.preset,
      surface: record.surface,
      appliedAt: record.appliedAt,
      appliedBy: record.appliedBy,
      undoUntil: undo.ok ? new Date(Date.parse(record.appliedAt) + UNDO_WINDOW_MS).toISOString() : null,
      editedSince: undo.ok ? undo.editedSince : false,
      // An apply always stores its previous values; an undo clears them.
      undone: !isPlainObject(record.previous)
    };
  }

  const config = resolveConfig(current);
  return {
    setUp: isSetUp(current),
    canApply,
    quickSetup,
    recommendedPreset: recommendPreset(memberCount ?? 0, lookups ? liveDjRole : hasDjRole(current)),
    liveDjRole,
    memberCount,
    roles: lookups ? assignable(lookups.roles, access.guildId).map((role) => ({ ...role, count: countOf(role.id) })) : [],
    countsAvailable: counts !== null,
    textChannels: lookups?.textChannels ?? [],
    current: {
      language: typeof current.language === "string" && current.language ? current.language : "auto",
      djRoles: config.djRoles,
      allowedTextChannels: Array.isArray(current.allowedTextChannels) ? (current.allowedTextChannels as string[]) : []
    },
    base: canApply ? current : null
  };
}

/**
 * Whether each server is set up, for the "Set up" badge on the servers list:
 * one query for all of them, each judged like GET /setup does (`isSetUp` over
 * the stored document with the schema defaults). A server with no stored
 * document is not set up. On a database failure the map is empty, so no
 * badge shows rather than a wrong one.
 */
export async function readSetUpFlags(guildIds: string[]): Promise<Map<string, boolean>> {
  const flags = new Map<string, boolean>();
  if (!guildIds.length) return flags;
  try {
    await connectToDatabase();
    const docs = await GuildSettingsModel.find({ guildId: { $in: guildIds } }).lean<Doc[]>();
    const stored = new Map(docs.map((doc) => [String(doc.guildId), doc]));
    for (const id of guildIds) {
      const doc = stored.get(id);
      flags.set(id, doc ? isSetUp(withSchemaDefaults(id, doc)) : false);
    }
  } catch (error) {
    console.warn("[quick-setup] Could not read setup state for the servers list:", (error as Error)?.message ?? error);
    flags.clear();
  }
  return flags;
}

// ---------------------------------------------------------------- apply

/**
 * Apply a preset: one `findOneAndUpdate` with one `$set` (settings, permission
 * rules and the undo snapshot together, so a setup is never half-applied),
 * then the settings bus and the audit log. When nothing would change (a double
 * click) nothing is written and the first snapshot stays.
 *
 * The caller has checked the `settings` group and validated `input` with
 * `parseSetupBody`. `settings` is the document as stored after the write.
 */
export async function applyQuickSetup(
  access: GuildAccess,
  input: QuickSetupInput,
  now: Date = new Date()
): Promise<{ ok: true; noop: boolean; settings: Doc }> {
  const current = currentSettings(access);
  const result = buildApply(current, input, { surface: "web", userId: access.userId, now });
  if (result.noop) return { ok: true, noop: true, settings: serialize(current) };

  const saved = (await GuildSettingsModel.findOneAndUpdate(
    { guildId: access.guildId },
    { $set: result.set },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean()) as Doc | null;
  if (!saved) throw new Error("The settings write returned no document");

  await publishSettingsChanged(access.guildId, [...result.changed, "quickSetup"]);

  const plain = Object.fromEntries(diffForSummary(current, result.set).map((change) => [change.key, change.after]));
  const permissions = summarizePermissionChange(resolveConfig(current), result.config);
  const details = [summarizeChanges(current, plain), permissions === "Saved without changes" ? "" : permissions].filter(Boolean).join("; ");
  await writeGuildAudit(access, "quicksetup.apply", `Quick setup "${input.preset}" (web)${details ? `: ${details}` : ""}`);

  return { ok: true, noop: false, settings: serialize(saved) };
}

// ----------------------------------------------------------------- undo

/**
 * Undo the last quick setup (one level, within 7 days): one `$set` of the
 * snapshot's previous values, then the settings bus and the audit log.
 */
export async function undoQuickSetup(
  access: GuildAccess,
  now: Date = new Date()
): Promise<{ ok: true } | { ok: false; reason: "none" | "expired" }> {
  const current = currentSettings(access);
  const result = buildUndo(current, now);
  if (!result.ok) return { ok: false, reason: result.reason };

  const saved = await GuildSettingsModel.findOneAndUpdate({ guildId: access.guildId }, { $set: result.set }, { new: true }).lean();
  if (!saved) throw new Error("The settings write found no document");

  await publishSettingsChanged(access.guildId, Object.keys(result.set));

  const record = readRecord(current);
  const what = record ? `"${record.preset}" setup of ${record.appliedAt.slice(0, 10)}` : "last setup";
  await writeGuildAudit(access, "quicksetup.undo", `Quick setup undone: ${what}${result.editedSince ? " (also reverted later edits)" : ""}`);
  return { ok: true };
}
