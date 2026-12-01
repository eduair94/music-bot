import { defineRouting } from "next-intl/routing";
import { DEFAULT_LOCALE, LOCALES } from "./locales";

/**
 * English URLs carry no prefix (/install); every other language does (/es/install).
 * The middleware never picks a language from cookies or Accept-Language: one URL
 * always returns the same HTML, so Cloudflare can cache pages by URL and search
 * engines index each language separately (hreflang). A visitor's browser language
 * is honoured by a small inline script on English pages instead (app/[locale]/layout.tsx).
 */
export const routing = defineRouting({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: "as-needed",
  localeDetection: false,
  localeCookie: false,
  alternateLinks: false,
});
