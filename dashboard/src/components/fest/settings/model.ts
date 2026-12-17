/**
 * Settings screen model: which fields each section owns, how a draft value is
 * compared with the saved one, what gets sent on save, inline validation, and
 * the recommended value of each field. Field names follow the bot's settings
 * document (models/GuildSettings.ts).
 */
import { PRESET_IDS, PRESET_SETTINGS, type PresetId } from "../../../../../shared/quickSetup";
import { MAX_QUEUE_SIZE_SETTING } from "../../../../../shared/queueLimits";

export type Doc = Record<string, unknown>;

export type SectionId = "playback" | "voice" | "channels" | "stages" | "look" | "commands" | "safety";

/** A section's title, intro and save labels live under settings.sections/intro/save.<id> in the message catalog. */
export interface SectionDef {
  id: SectionId;
  /** Settings document keys saved by this section (Stages saves bindings instead). */
  keys: string[];
}

export const SECTIONS: SectionDef[] = [
  {
    id: "playback",
    keys: ["defaultVolume", "maxVolume", "maxQueueSize", "maxSongDuration", "preventDuplicates", "autoplay", "voteSkipPercentage", "crossfadeSeconds"],
  },
  { id: "voice", keys: ["autoLeaveEmpty", "autoLeaveTimeout"] },
  { id: "channels", keys: ["allowedTextChannels", "allowedVoiceChannels", "logChannelId", "playerChannelId"] },
  { id: "stages", keys: [] },
  { id: "look", keys: ["language", "embedColor", "tips"] },
  { id: "commands", keys: ["disabledModules", "disabledCommands"] },
  { id: "safety", keys: ["blacklistedUsers"] },
];

/** What GET /setup says that decides the "Recommended" values (a subset of SetupState). */
export interface RecommendationSource {
  quickSetup: { preset: PresetId; undone?: boolean } | null;
  recommendedPreset: PresetId;
}

/**
 * The preset whose values Settings recommends, so they agree with what the
 * setup wizard told this server: the preset it applied (unless that setup was
 * undone), else the one quick setup recommends for it (Friends on most
 * servers). Null until GET /setup has loaded: no "Recommended" hint shows
 * before then, rather than a wrong one that changes a moment later.
 */
export function recommendationPreset(setup: RecommendationSource | null | undefined): PresetId | null {
  if (!setup) return null;
  const applied = setup.quickSetup;
  return applied && !applied.undone ? applied.preset : setup.recommendedPreset;
}

/** A preset's recommended values for each field: the preset's own numbers, else the GuildSettings model default. */
function presetRecommendation(preset: PresetId): Readonly<Doc> {
  const values = PRESET_SETTINGS[preset];
  return Object.freeze({
    defaultVolume: values.defaultVolume,
    maxVolume: 100,
    maxQueueSize: values.maxQueueSize,
    maxSongDuration: values.maxSongDuration,
    preventDuplicates: values.preventDuplicates,
    autoplay: values.autoplay,
    // The vote share a preset that votes writes, which is also the model default.
    voteSkipPercentage: 50,
    autoLeaveEmpty: values.autoLeaveEmpty,
    autoLeaveTimeout: values.autoLeaveTimeout,
    language: "auto",
  });
}

const RECOMMENDED_BY_PRESET = Object.fromEntries(PRESET_IDS.map((preset) => [preset, presetRecommendation(preset)])) as Record<
  PresetId,
  Readonly<Doc>
>;

/**
 * What each field is recommended to be under a preset ("Recommended: X" and
 * "Reset to recommended"; frozen, never mutated). Channels, lists, the log
 * channel, the message colour and 24/7 have no recommendation.
 */
export function recommendedValues(preset: PresetId): Readonly<Doc> {
  return RECOMMENDED_BY_PRESET[preset];
}

/**
 * The recommended values of the section's keys that have one (empty when none
 * do, and for every section while `recommended` is null: not loaded yet).
 */
export function recommendedFor(id: SectionId, recommended: Readonly<Doc> | null): Doc {
  if (!recommended) return {};
  const keys = SECTIONS.find((s) => s.id === id)?.keys ?? [];
  return Object.fromEntries(keys.filter((k) => k in recommended).map((k) => [k, recommended[k]]));
}

/**
 * "Reset to recommended": the draft with the section's recommended values in
 * it. Only the draft changes; the member still presses Save.
 */
export function resetToRecommended(edits: Doc, id: SectionId, recommended: Readonly<Doc> | null): Doc {
  return { ...edits, ...recommendedFor(id, recommended) };
}

/**
 * The bot's shipped locales (utils/i18n.ts BOT_LOCALES), stored exactly the
 * way `/language` stores them. Native name first, English name after.
 */
export const LANGUAGES: { code: string; native: string; english: string }[] = [
  { code: "ar", native: "العربية", english: "Arabic" },
  { code: "bg", native: "Български", english: "Bulgarian" },
  { code: "zh_cn", native: "简体中文", english: "Chinese, Simplified" },
  { code: "zh_sg", native: "简体中文（新加坡）", english: "Chinese, Singapore" },
  { code: "zh_tw", native: "繁體中文", english: "Chinese, Traditional" },
  { code: "cs", native: "Čeština", english: "Czech" },
  { code: "nl", native: "Nederlands", english: "Dutch" },
  { code: "en", native: "English", english: "English" },
  { code: "fr", native: "Français", english: "French" },
  { code: "de", native: "Deutsch", english: "German" },
  { code: "el", native: "Ελληνικά", english: "Greek" },
  { code: "id", native: "Bahasa Indonesia", english: "Indonesian" },
  { code: "it", native: "Italiano", english: "Italian" },
  { code: "ja", native: "日本語", english: "Japanese" },
  { code: "ko", native: "한국어", english: "Korean" },
  { code: "mi", native: "Te Reo Māori", english: "Māori" },
  { code: "nb", native: "Norsk bokmål", english: "Norwegian" },
  { code: "fa", native: "فارسی", english: "Persian" },
  { code: "pl", native: "Polski", english: "Polish" },
  { code: "pt_br", native: "Português (Brasil)", english: "Portuguese, Brazil" },
  { code: "ro", native: "Română", english: "Romanian" },
  { code: "ru", native: "Русский", english: "Russian" },
  { code: "es", native: "Español", english: "Spanish" },
  { code: "sv", native: "Svenska", english: "Swedish" },
  { code: "th", native: "ไทย", english: "Thai" },
  { code: "tr", native: "Türkçe", english: "Turkish" },
  { code: "uk", native: "Українська", english: "Ukrainian" },
  { code: "vi", native: "Tiếng Việt", english: "Vietnamese" },
];

const LANGUAGE_ALIASES: Record<string, string> = {
  en_us: "en",
  en_gb: "en",
  es_es: "es",
  es_419: "es",
  no: "nb",
  sv_se: "sv",
  pt: "pt_br",
  pt_pt: "pt_br",
  zh: "zh_cn",
};

/** Same mapping the bot applies (toBotLocale), so "pt-BR" and "pt_br" read as one value. */
export function normLanguage(v: unknown): string {
  const raw = typeof v === "string" && v ? v : "auto";
  if (raw === "auto") return "auto";
  const n = raw.toLowerCase().replace("-", "_");
  if (LANGUAGES.some((l) => l.code === n)) return n;
  if (LANGUAGE_ALIASES[n]) return LANGUAGE_ALIASES[n];
  const short = n.split("_")[0];
  if (LANGUAGES.some((l) => l.code === short)) return short;
  return raw;
}

/** Wait-before-leaving presets, in seconds (the bot accepts 30 to 3600). */
export const LEAVE_PRESETS = [30, 60, 120, 300, 600, 900, 1800, 3600];

/** A wait as a message under settings.voice.duration ("5 minutes", "1 hour", "2 min 30 s"). */
export type SecondsLabel =
  | { key: "seconds"; values: { count: number } }
  | { key: "hour"; values?: undefined }
  | { key: "minutes"; values: { count: number } }
  | { key: "minutesSeconds"; values: { min: number; sec: number } };

export function fmtSeconds(sec: number): SecondsLabel {
  if (sec < 60) return { key: "seconds", values: { count: sec } };
  const min = sec / 60;
  if (min === 60) return { key: "hour" };
  if (Number.isInteger(min)) return { key: "minutes", values: { count: min } };
  return { key: "minutesSeconds", values: { min: Math.floor(min), sec: sec % 60 } };
}

export interface Stay247 {
  enabled: boolean;
  voiceChannelId: string | null;
  [k: string]: unknown;
}

export function stay247Of(v: unknown): Stay247 {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Stay247>;
  return { ...o, enabled: Boolean(o.enabled), voiceChannelId: o.voiceChannelId ?? null };
}

export function num(v: unknown, fallback = 0): number {
  return typeof v === "number" ? v : v == null || v === "" ? fallback : Number(v);
}

export function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : [];
}

/** Comparable form of a field, so "no real change" never shows as unsaved. */
export function comparable(key: string, v: unknown): unknown {
  switch (key) {
    case "maxSongDuration":
      // Edited in minutes; 905 s and 900 s both read "15 min".
      return Math.round(num(v) / 60);
    case "stay247": {
      const s = stay247Of(v);
      return { enabled: s.enabled, voiceChannelId: s.enabled ? s.voiceChannelId : null };
    }
    case "language":
      return normLanguage(v);
    case "embedColor":
      return typeof v === "string" ? v.toLowerCase() : v;
    case "logChannelId":
    case "playerChannelId":
      return v || null;
    case "allowedTextChannels":
    case "allowedVoiceChannels":
    case "disabledCommands":
    case "disabledModules":
    case "blacklistedUsers":
      return [...list(v)].sort();
    default:
      return v ?? null;
  }
}

export function same(key: string, a: unknown, b: unknown): boolean {
  const x = comparable(key, a);
  const y = comparable(key, b);
  if (typeof x === "number" && typeof y === "number" && Number.isNaN(x) && Number.isNaN(y)) return true;
  return JSON.stringify(x) === JSON.stringify(y);
}

/** Message key under settings.errors for an inline problem. */
export type ValidationKey =
  | "number"
  | "defaultVolume"
  | "maxVolume"
  | "queueSize"
  | "voteSkip"
  | "crossfade"
  | "minutesNumber"
  | "minutesNegative"
  | "maxBelowDefault"
  | "leaveTimeout"
  | "stay247Channel"
  | "embedColor";

export interface FieldIssue {
  key: ValidationKey;
  values?: Record<string, number>;
}

/** Inline problems for one section, keyed by field (worded where they show). */
export function validate(id: SectionId, get: (k: string) => unknown): Record<string, FieldIssue> {
  const e: Record<string, FieldIssue> = {};
  const intIn = (k: string, lo: number, hi: number, key: ValidationKey) => {
    const v = num(get(k), NaN);
    if (!Number.isFinite(v)) e[k] = { key: "number" };
    else if (!Number.isInteger(v) || v < lo || v > hi) e[k] = { key };
  };
  if (id === "playback") {
    intIn("defaultVolume", 0, 100, "defaultVolume");
    intIn("maxVolume", 0, 100, "maxVolume");
    intIn("maxQueueSize", 1, MAX_QUEUE_SIZE_SETTING, "queueSize");
    intIn("voteSkipPercentage", 1, 100, "voteSkip");
    // Unset on servers from before crossfade existed: that is 0 (off), not a missing number.
    const fade = num(get("crossfadeSeconds") ?? 0, NaN);
    if (!Number.isFinite(fade)) e.crossfadeSeconds = { key: "number" };
    else if (!Number.isInteger(fade) || fade < 0 || fade > 12) e.crossfadeSeconds = { key: "crossfade" };
    const minutes = num(get("maxSongDuration"), NaN) / 60;
    if (!Number.isFinite(minutes)) e.maxSongDuration = { key: "minutesNumber" };
    else if (minutes < 0) e.maxSongDuration = { key: "minutesNegative" };
    if (!e.maxVolume && !e.defaultVolume && num(get("maxVolume")) < num(get("defaultVolume"))) {
      e.maxVolume = { key: "maxBelowDefault", values: { volume: num(get("defaultVolume")) } };
    }
  }
  if (id === "voice") {
    intIn("autoLeaveTimeout", 30, 3600, "leaveTimeout");
    const s = stay247Of(get("stay247"));
    if (s.enabled && !s.voiceChannelId) e.stay247 = { key: "stay247Channel" };
  }
  if (id === "look") {
    const c = get("embedColor");
    if (typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) e.embedColor = { key: "embedColor" };
  }
  return e;
}

/** Value sent for a changed field (merged where the document nests it). */
export function outgoing(key: string, draft: unknown, saved: unknown): unknown {
  if (key === "stay247") {
    const s = stay247Of(draft);
    return { ...stay247Of(saved), enabled: s.enabled, voiceChannelId: s.voiceChannelId };
  }
  if (key === "language") return normLanguage(draft);
  if (key === "logChannelId" || key === "playerChannelId") return draft || null;
  if (key === "maxSongDuration") return Math.round(num(draft) / 60) * 60;
  return draft;
}

/** Stage colour per bot instance; its name is settings.stages.colour.<key>. */
const STAGE_COLOURS = ["red", "blue", "yellow", "green", "magenta", "teal", "orange", "violet"] as const;

export type StageColourKey = (typeof STAGE_COLOURS)[number] | "none";

export function stageColourKey(instance: number): StageColourKey {
  return STAGE_COLOURS[instance - 1] ?? "none";
}
