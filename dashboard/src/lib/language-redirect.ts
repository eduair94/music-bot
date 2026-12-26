import { DEFAULT_LOCALE, LOCALES, localeForLanguage } from "@/i18n/locales";
import { publicHost } from "./https-redirect";

/**
 * People (and AI answers) write a language the short or the regional way:
 * /pt, /zh/install, /es-AR. Those were a 404 (2026-12-26); they go to the
 * language the site has for them, keeping the rest of the address. Null for
 * the site's own languages (next-intl sees to their upper and lower case)
 * and for anything that is no language of ours.
 */
export function languageRedirectUrl(url: URL, headers: Headers): string | null {
  const [, tag, rest] = /^\/([a-z]{2}(?:-[a-z0-9]{2,4})?)(\/.*)?$/i.exec(url.pathname) ?? [];
  if (!tag || LOCALES.some((locale) => locale.toLowerCase() === tag.toLowerCase())) return null;
  const locale = localeForLanguage(tag);
  if (!locale) return null;
  const path = `${locale === DEFAULT_LOCALE ? "" : `/${locale}`}${rest ?? ""}` || "/";
  const host = publicHost(url, headers);
  return `${host ? `https://${host}` : url.origin}${path}${url.search}`;
}
