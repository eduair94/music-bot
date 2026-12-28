/**
 * Public site constants — single source of truth for URLs and identity
 * used across metadata, structured data, and landing components.
 */

import { SITE_URL as PUBLIC_SITE_URL, SUPPORT_INVITE_URL } from "../../../shared/links";

export const SITE_NAME = "Bypass";

/**
 * Absolute origin used for canonical URLs, Open Graph images, and the sitemap.
 * Deliberately not derived from NEXTAUTH_URL so a localhost dev value can never
 * leak into prerendered metadata.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || PUBLIC_SITE_URL
).replace(/\/+$/, "");

export const SITE_TAGLINE = "Studio-Grade Discord Music Bot";

export const SITE_DESCRIPTION =
  "Free Discord music bot with studio-grade audio up to 256 kbps. Play YouTube and Spotify links, add audio filters and run it all from a web dashboard.";

export const DISCORD_INVITE = process.env.NEXT_PUBLIC_DISCORD_INVITE || SUPPORT_INVITE_URL;

export { FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL, SPOTIFY_PROVIDER_HOST, SPOTIFY_PROVIDER_URL } from "../../../shared/links";
/** Read by a person: mail to it reaches the support inbox. */
export const CONTACT_EMAIL = "admin@bypassmusicbot.com";

export const GITHUB_URL = "https://github.com/eduair94/music-bot";
export const GITHUB_ISSUES_URL = `${GITHUB_URL}/issues`;

/** Number of bot locales shipped in /locales. */
export const LANGUAGE_COUNT = 28;
