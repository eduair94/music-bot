import { isLocale } from "@/i18n/locales";
import { localizedPath } from "@/i18n/seo";

/**
 * A site path in the page's language: "/install" → "/es/install" on Spanish
 * pages, unchanged in English. The assistant names pages without a language
 * (site map paths), so links in answers, `navigate` and the sign-in link go
 * through here. A path that already names a language is kept as it is.
 */
export function inLocale(locale: string, path: string): string {
  const first = path.split(/[/?#]/)[1];
  if (!isLocale(locale) || isLocale(first)) return path;
  return localizedPath(locale, path);
}
