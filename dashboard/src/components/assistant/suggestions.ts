/**
 * The starter questions shown in an empty chat, chosen by the page the
 * visitor is on and whether they are signed in (`null` while that is not
 * known yet). Pure; the widget renders whatever comes back.
 */

const LANDING = ["How do I add Bypass?", "What does premium include?", "Show me the music commands"] as const;
const SERVER = ["What's playing?", "Skip this song", "Volume 50", "Only DJs can skip"] as const;
const SIGN_IN = "Sign in with Discord";

/** The signed-in areas of the site (the `fest` skin); everything else is the public landing. */
const DASHBOARD_ROOTS = ["/dashboard", "/servers", "/collections", "/premium", "/profile", "/my-bots", "/help"] as const;

export function isDashboardPath(path: string): boolean {
  return DASHBOARD_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

export function suggestionsFor(path: string, signedIn: boolean | null): string[] {
  if (isDashboardPath(path)) {
    if (signedIn === false) return [SIGN_IN];
    if (signedIn === true && /^\/servers\/[^/]+/.test(path)) return [...SERVER];
  }
  return [...LANDING];
}
