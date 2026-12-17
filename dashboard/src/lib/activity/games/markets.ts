/**
 * Spotify daily-chart markets offered by Higher or Lower: Global plus the
 * biggest markets of our Spotify data API (the bot's services/charts.ts lists
 * all 72). Names come from Intl.DisplayNames in the player's language.
 */
export const HOL_MARKETS = [
  "global",
  "us",
  "gb",
  "br",
  "mx",
  "es",
  "ar",
  "de",
  "fr",
  "it",
  "jp",
  "id",
  "ph",
  "in",
  "ca",
  "au",
] as const;

export type HolMarket = (typeof HOL_MARKETS)[number];

export function isMarket(value: string): value is HolMarket {
  return (HOL_MARKETS as readonly string[]).includes(value);
}

/** 🇦🇷 for "ar", 🌍 for global. */
export function marketFlag(code: string): string {
  if (code === "global" || code.length !== 2) return "🌍";
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** A market's name in a language ("es" → "Estados Unidos"); `global` = the caller's own word. */
export function marketName(code: string, locale: string, globalLabel: string): string {
  if (code === "global") return globalLabel;
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
