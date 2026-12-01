/**
 * Helpers that turn quick-setup values into words. The copy itself lives in
 * messages/en/onboarding.json (namespace `onboarding`); components translate
 * with `useTranslations("onboarding")` and pass that `t` in here. Keys follow
 * shared/quickSetup.ts: every `SummaryKey` (`summaryLines.*`), `SetupWarning`
 * (`warnings.*`) and `PresetId` (`presets.*`) has its entry (strings.test.ts).
 *
 * The English-only constants at the end (ENTRY, SETTINGS_HELP, EMPTY) are
 * kept for files outside onboarding that still import them; they read the
 * same catalog (`entry.*`, `settingsHelp.*`, `empty.*`), so switch those to
 * `t(...)` and delete them here.
 */
import { createTranslator } from "next-intl";
import onboarding from "../../../messages/en/onboarding.json";
import type { Messages } from "../../i18n/catalog";
import { LANGUAGES, normLanguage } from "../fest/settings/model";

/** What `useTranslations("onboarding")` returns. */
export type OnboardingT = ReturnType<typeof createTranslator<Messages, "onboarding">>;

/** The English catalog as a translator: tests, and callers that have no `t` yet. */
export const englishT: OnboardingT = createTranslator({
  locale: "en",
  messages: { onboarding } as unknown as Messages,
  namespace: "onboarding",
});

// ------------------------------------------------- settings in the diff

/** Settings an apply can change (keys of `diffForSummary`) that have a label under `changes.*`. */
export type ChangeKey = keyof typeof onboarding.changes;

export function isChangeKey(key: string): key is ChangeKey {
  return Object.prototype.hasOwnProperty.call(onboarding.changes, key);
}

/** Lookups `formatValue` needs: a channel's display name (null when unknown), a language's label, and a list joiner. */
export interface ValueNames {
  channel: (id: string) => string | null;
  language: (code: string) => string;
  /** "#a, #b" in the viewer's language; joined with ", " when absent. */
  list?: (items: string[]) => string;
}

function seconds(sec: number, t: OnboardingT): string {
  if (sec < 60) return t("values.seconds", { count: sec });
  if (sec === 3600) return t("values.hour");
  return t("values.minutes", { count: Math.round(sec / 60) });
}

/** A setting's value in plain words ("On", "10 minutes", "#music"). Absent values read "Default". */
export function formatValue(key: string, value: unknown, names: ValueNames, t: OnboardingT): string {
  if (value === null || value === undefined) return t("values.default");
  if (typeof value === "boolean") return value ? t("values.on") : t("values.off");
  switch (key) {
    case "maxQueueSize":
      return t("values.songs", { count: Number(value) });
    case "maxSongDuration":
      return Number(value) === 0 ? t("values.noLimit") : seconds(Number(value), t);
    case "defaultVolume":
      return t("values.percent", { share: Number(value) / 100 });
    case "autoLeaveTimeout":
      return seconds(Number(value), t);
    case "language":
      return names.language(String(value));
    case "allowedTextChannels": {
      const ids = Array.isArray(value) ? value.map(String) : [];
      if (!ids.length) return t("values.anyChannel");
      const known = ids.map(names.channel).filter((name): name is string => Boolean(name));
      const unknown = ids.length - known.length;
      if (!known.length) return t("values.channels", { count: unknown });
      const joined = names.list ? names.list(known) : known.join(", ");
      return unknown ? t("values.channelsMore", { names: joined, count: unknown }) : joined;
    }
    default:
      return String(value);
  }
}

/** A language code as shown in the wizard; `auto` gets the agreed label. */
export function languageName(code: string, t: OnboardingT): string {
  if (code === "auto") return t("language.auto");
  const lang = LANGUAGES.find((l) => l.code === normLanguage(code));
  if (!lang) return code;
  return lang.native === lang.english ? lang.native : `${lang.native} · ${lang.english}`;
}

/** A text channel as shown in the wizard. */
export function channelLabel(name: string, parentName?: string | null): string {
  return parentName ? `#${name} · ${parentName}` : `#${name}`;
}

/** "29 Nov 2026" in the viewer's own locale. */
export function shortDate(iso: string, locale: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

const PERCENT_KEYS = new Set(["defaultVolume", "maxVolume", "voteSkipPercentage"]);

/** A recommended value as the settings page prints it ("70%", "10 minutes", "On", "Automatic"). */
export function recommendedLabel(key: string, value: unknown, t: OnboardingT = englishT): string {
  if (PERCENT_KEYS.has(key)) return t("values.percent", { share: Number(value) / 100 });
  if (key === "language") return value === "auto" ? t("values.automatic") : languageName(String(value), t);
  return formatValue(key, value, { channel: () => null, language: (code) => languageName(code, t) }, t);
}
