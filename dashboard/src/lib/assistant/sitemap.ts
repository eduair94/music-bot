/**
 * Pages the site assistant may link to or navigate to (spec §6.4).
 *
 * `checkNavigatePath` is the allowlist the `navigate` tool enforces; whether a
 * guild page belongs to one of the visitor's servers is checked by the caller.
 * `siteMapText` is the same list as plain text for the system prompt.
 *
 * Pure: no `server-only`, no `@/` imports, no env reads.
 */

import { commandPageSlugs } from "../../data/commandDocs";

/** Path → what is there, in site-map order. Keys are the allowlist. */
const PUBLIC_PAGES: Readonly<Record<string, string>> = {
  "/": "home: features, plans and pricing, FAQ",
  "/commands": "every command",
  "/install": "how to add Bypass to a server",
  "/invite": "opens Discord to add Bypass to a server",
  "/compare": "Bypass next to other music bots",
  "/status": "live bot status",
  "/changelog": "what changed in Bypass, day by day",
  "/support": "help and the support server",
  "/privacy": "privacy policy",
  "/terms": "terms of service",
  "/login": "sign in with Discord",
  "/assistant": "this chat, full page",
};

const SIGNED_IN_PAGES: Readonly<Record<string, string>> = {
  "/dashboard": "same as /servers",
  "/servers": "the visitor's servers, and ones they can add Bypass to",
  "/collections": "the visitor's saved playlists",
  "/premium": "premium perks and status",
  "/profile": "the visitor's profile",
  "/pass": "the visitor's daily and weekly music tasks, badges, card skins, ranking and invite link",
  "/help": "dashboard help",
};

/** Appended to `/servers/<id>`; "" is the server overview. */
const GUILD_PAGES: Readonly<Record<string, string>> = {
  "": "a server's bots",
  "/player": "live player and queue",
  "/settings": "server settings",
  "/permissions": "who can do what",
  "/activity": "recent activity",
  "/setup": "quick setup",
};

export const PUBLIC_PATHS: readonly string[] = Object.keys(PUBLIC_PAGES);
export const SIGNED_IN_PATHS: readonly string[] = Object.keys(SIGNED_IN_PAGES);
export const GUILD_SUBPAGES: readonly string[] = Object.keys(GUILD_PAGES);

export type PathCheck =
  | { ok: true; path: string; needsSignIn: boolean; guildId?: string }
  | { ok: false; reason: "not_allowed" };

const NOT_ALLOWED: PathCheck = { ok: false, reason: "not_allowed" };
const SNOWFLAKE = /^\d{17,20}$/;
const COMMAND_PAGE = /^\/commands\/([^/]+)$/;
const GUILD_PAGE = /^\/servers\/([^/]+)(\/[^/]+)?$/;

export function checkNavigatePath(raw: string, commandSlugs: ReadonlySet<string>): PathCheck {
  let path = raw.trim();
  // Same-origin pathname only: no scheme, no protocol-relative "//", no query,
  // hash, backslash or dot-dot segment.
  if (!path.startsWith("/") || /[?#\\]/.test(path) || path.includes("..") || path.includes("//")) return NOT_ALLOWED;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);

  if (PUBLIC_PATHS.includes(path)) return { ok: true, path, needsSignIn: false };
  const command = COMMAND_PAGE.exec(path);
  if (command) return commandSlugs.has(command[1]) ? { ok: true, path, needsSignIn: false } : NOT_ALLOWED;
  if (SIGNED_IN_PATHS.includes(path)) return { ok: true, path, needsSignIn: true };

  const guild = GUILD_PAGE.exec(path);
  if (guild && SNOWFLAKE.test(guild[1]) && GUILD_SUBPAGES.includes(guild[2] ?? "")) {
    return { ok: true, path, needsSignIn: true, guildId: guild[1] };
  }
  return NOT_ALLOWED;
}

/** The server id of a `/servers/<snowflake>[/...]` page, else null. */
export function guildIdFromPath(path: string): string | null {
  const m = /^\/servers\/(\d+)(?:\/|$)/.exec(path);
  return m && SNOWFLAKE.test(m[1]) ? m[1] : null;
}

const listPages = (pages: Readonly<Record<string, string>>, prefix = "") =>
  Object.entries(pages)
    .map(([path, what]) => `${prefix}${path} (${what})`)
    .join("; ");

const SITE_MAP_TEXT = [
  "Site map. Link or navigate only to these paths; <id> is a server id.",
  `Public: ${listPages(PUBLIC_PAGES)}.`,
  `Command manual pages: ${Object.values(commandPageSlugs)
    .map((slug) => `/commands/${slug}`)
    .join(", ")}.`,
  `Signed in only: ${listPages(SIGNED_IN_PAGES)}; ${listPages(GUILD_PAGES, "/servers/<id>")}.`,
].join("\n");

export function siteMapText(): string {
  return SITE_MAP_TEXT;
}
