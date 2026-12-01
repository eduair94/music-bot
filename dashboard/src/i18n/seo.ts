import { SITE_URL } from "@/lib/site";
import type { Metadata } from "next";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "./locales";

/** "/install" in `locale`: English keeps the bare path, other languages get a prefix (/es/install). */
export function localizedPath(locale: Locale, path: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  if (locale === DEFAULT_LOCALE) return clean;
  return clean === "/" ? `/${locale}` : `/${locale}${clean}`;
}

/** hreflang map for one page: every language plus x-default (English), as absolute URLs. */
export function languageAlternates(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const locale of LOCALES) out[locale] = `${SITE_URL}${localizedPath(locale, path)}`;
  out["x-default"] = `${SITE_URL}${localizedPath(DEFAULT_LOCALE, path)}`;
  return out;
}

/**
 * `alternates` for a public page's generateMetadata: canonical in the page's own
 * language plus the hreflang links to the other languages.
 *   alternates: pageAlternates(locale, "/install")
 */
export function pageAlternates(locale: Locale, path: string): NonNullable<Metadata["alternates"]> {
  return { canonical: localizedPath(locale, path), languages: languageAlternates(path) };
}
