import { DEFAULT_LOCALE, type Locale, localeForLanguage } from "../../i18n/locales";

/**
 * The Activity's language: the first supported one in the player's
 * Accept-Language (Discord's client sends its own UI language). The site keeps
 * one HTML per URL for the edge cache; the Activity is never cached, so it
 * can follow the header.
 */
export function localeFromAcceptLanguage(header: string | null): Locale {
  for (const part of (header ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim();
    const locale = tag ? localeForLanguage(tag) : null;
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}
