/**
 * The starter questions shown in an empty chat, chosen by the page the
 * visitor is on and whether they are signed in (`null` while that is not
 * known yet). Pure: it returns ids; the widget shows `assistant.suggestions.<id>`
 * (and sends that text), or the sign-in button for `signIn`. Paths are
 * without the language prefix (usePathname from @/i18n/navigation).
 */

const LANDING = ["add", "premium", "commands"] as const;
const SERVER = ["playing", "skip", "volume", "djs"] as const;
const SIGN_IN = "signIn";

export type SuggestionId = (typeof LANDING)[number] | (typeof SERVER)[number] | typeof SIGN_IN;

/** The signed-in areas of the site (the `fest` skin); everything else is the public landing. */
const DASHBOARD_ROOTS = ["/dashboard", "/servers", "/collections", "/premium", "/profile", "/pass", "/my-bots", "/help"] as const;

export function isDashboardPath(path: string): boolean {
  return DASHBOARD_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

export function suggestionsFor(path: string, signedIn: boolean | null): SuggestionId[] {
  if (isDashboardPath(path)) {
    if (signedIn === false) return [SIGN_IN];
    if (signedIn === true && /^\/servers\/[^/]+/.test(path)) return [...SERVER];
  }
  return [...LANDING];
}
