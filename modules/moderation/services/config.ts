import { ModerationConfig } from "../models/ModerationConfig";
import { DEFAULT_ESCALATION, type EscalationRule } from "./escalationLogic";

/**
 * Read and change a server's moderation settings. Reads are cached for a
 * minute: every action reads them (mod log, DMs, escalation) and they change
 * rarely. A change made through another Bypass instance shows up here within
 * that minute.
 */

export interface ModerationSettings {
  logChannelId: string | null;
  dmMembers: boolean;
  escalationEnabled: boolean;
  /** The server's own rules, or the defaults when it never set any. */
  escalationRules: EscalationRule[];
  /** Whether escalationRules are the defaults. */
  defaultRules: boolean;
}

export interface ModerationSettingsChange {
  logChannelId?: string | null;
  dmMembers?: boolean;
  escalationEnabled?: boolean;
  /** null = back to the default rules. */
  escalationRules?: EscalationRule[] | null;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; settings: ModerationSettings }>();

function defaults(): ModerationSettings {
  return {
    logChannelId: null,
    dmMembers: true,
    escalationEnabled: true,
    escalationRules: DEFAULT_ESCALATION.map((rule) => ({ ...rule })),
    defaultRules: true
  };
}

export async function getModerationSettings(guildId: string): Promise<ModerationSettings> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.settings;

  const doc = await ModerationConfig.findOne({ guildId }).lean();
  const base = defaults();
  const settings: ModerationSettings = doc
    ? {
        logChannelId: doc.logChannelId ?? null,
        dmMembers: doc.dmMembers ?? true,
        escalationEnabled: doc.escalationEnabled ?? true,
        escalationRules: doc.escalationRules?.length
          ? doc.escalationRules.map((r) => (r.durationMs ? { warnings: r.warnings, action: r.action, durationMs: r.durationMs } : { warnings: r.warnings, action: r.action }))
          : base.escalationRules,
        defaultRules: !doc.escalationRules?.length
      }
    : base;
  cache.set(guildId, { at: Date.now(), settings });
  return settings;
}

export async function updateModerationSettings(guildId: string, change: ModerationSettingsChange): Promise<ModerationSettings> {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ""> = {};
  if (change.logChannelId !== undefined) $set.logChannelId = change.logChannelId;
  if (change.dmMembers !== undefined) $set.dmMembers = change.dmMembers;
  if (change.escalationEnabled !== undefined) $set.escalationEnabled = change.escalationEnabled;
  if (change.escalationRules === null) $unset.escalationRules = "";
  else if (change.escalationRules) $set.escalationRules = change.escalationRules;

  const update: Record<string, unknown> = { $setOnInsert: { guildId } };
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  await ModerationConfig.updateOne({ guildId }, update, { upsert: true });
  cache.delete(guildId);
  return getModerationSettings(guildId);
}
