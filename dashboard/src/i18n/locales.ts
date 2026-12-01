/**
 * Site languages: the ten most used languages on the internet (Internet World
 * Stats), in picker order. Shared by middleware (edge), server and client code,
 * so this file must stay dependency-free.
 */
export const LOCALES = ["en", "es", "pt-BR", "fr", "de", "ru", "zh-CN", "ja", "ar", "id"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Cookie that remembers a language picked by hand (read by the inline redirect script in [locale]/layout). */
export const LOCALE_COOKIE = "NEXT_LOCALE";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const LOCALE_INFO: Record<Locale, { name: string; english: string; og: string; dir: "ltr" | "rtl" }> = {
  en: { name: "English", english: "English", og: "en_US", dir: "ltr" },
  es: { name: "Español", english: "Spanish", og: "es_ES", dir: "ltr" },
  "pt-BR": { name: "Português (Brasil)", english: "Portuguese (Brazil)", og: "pt_BR", dir: "ltr" },
  fr: { name: "Français", english: "French", og: "fr_FR", dir: "ltr" },
  de: { name: "Deutsch", english: "German", og: "de_DE", dir: "ltr" },
  ru: { name: "Русский", english: "Russian", og: "ru_RU", dir: "ltr" },
  "zh-CN": { name: "简体中文", english: "Chinese (Simplified)", og: "zh_CN", dir: "ltr" },
  ja: { name: "日本語", english: "Japanese", og: "ja_JP", dir: "ltr" },
  ar: { name: "العربية", english: "Arabic", og: "ar_AR", dir: "rtl" },
  id: { name: "Bahasa Indonesia", english: "Indonesian", og: "id_ID", dir: "ltr" },
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Locale for a browser language tag ("es-AR" → "es", "pt" → "pt-BR", "zh-TW" → null).
 * Mirrors the inline redirect script in app/[locale]/layout.tsx; keep them in step.
 */
export function localeForLanguage(tag: string): Locale | null {
  const lower = tag.toLowerCase();
  if (lower.startsWith("pt")) return "pt-BR";
  if (lower === "zh" || lower.startsWith("zh-cn") || lower.startsWith("zh-hans") || lower.startsWith("zh-sg")) return "zh-CN";
  if (lower.startsWith("zh")) return null;
  const base = lower.split("-")[0];
  const hit = LOCALES.find((l) => l.toLowerCase() === base);
  return hit ?? null;
}
