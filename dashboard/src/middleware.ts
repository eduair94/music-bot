import { auth } from "@/auth";
import { LOCALES } from "@/i18n/locales";
import { ACTIVITY_PATH, isActivityLaunch } from "@/lib/activity/launch";
import { httpsRedirectUrl } from "@/lib/https-redirect";
import { languageRedirectUrl } from "@/lib/language-redirect";
import { routing } from "@/i18n/routing";
import createIntlMiddleware from "next-intl/middleware";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

/**
 * next-intl maps /x to the English route and /es/x to the Spanish one (and sends
 * /en/x to /x). It never reads cookies or Accept-Language (routing.ts), so a URL
 * always returns the same HTML.
 */
const intl = createIntlMiddleware(routing);

/** API routes keep the session roll but have no locale segment. */
const apiWithSession = auth(() => NextResponse.next());

const LOCALE_SEGMENT = LOCALES.map((l) => l.replace("-", "\-")).join("|");

/** Prerendered marketing pages (in any language) never read a session; they only need the locale routing. */
const PUBLIC_PAGE = new RegExp(
  `^(?:/(?:${LOCALE_SEGMENT}))?(?:/|/(?:login|commands|install|privacy|terms|invite|support|status|changelog|assistant|alternatives)(?:/.*)?)?$`,
);

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  const secure = httpsRedirectUrl(req.nextUrl, req.headers);
  if (secure) return NextResponse.redirect(secure, 301);
  const language = languageRedirectUrl(req.nextUrl, req.headers);
  if (language) return NextResponse.redirect(language, 308);
  const { pathname } = req.nextUrl;
  // Discord launching the games Activity at the proxy's root (lib/activity/launch.ts).
  if (isActivityLaunch(pathname, req.nextUrl.searchParams)) {
    const url = req.nextUrl.clone();
    url.pathname = ACTIVITY_PATH;
    return NextResponse.rewrite(url);
  }
  if (pathname.startsWith("/api/")) return apiWithSession(req, event as never);
  if (PUBLIC_PAGE.test(pathname)) return intl(req);
  // Signed-in areas: Auth.js reads (and rolls) the session cookie, then the locale
  // routing runs. It must use the ORIGINAL request: the copy Auth.js hands its
  // callback has its origin swapped for AUTH_URL, and a rewrite to another origin
  // becomes an external proxy request.
  return auth(() => intl(req))(req, event as never);
}

export const config = {
  matcher: [
    /*
     * Everything except Auth.js routes, public API, Next internals, files with an
     * extension, the root-level metadata images (they live outside [locale]) and
     * the games Activity (/activity and its API: no locale, no site session).
     */
    // Double backslashes: the string must hold `\.` (a literal dot) for Next's matcher.
    "/((?!api/auth|api/public|api/activity|activity(?:/|$)|_next/static|_next/image|_vercel|opengraph-image|twitter-image|apple-icon|icon|manifest\\.webmanifest|sitemap\\.xml|robots\\.txt|.*\\..*).*)",
  ],
};
