import localFont from "next/font/local";

/*
 * The festival-bill faces shared by the public site and the dashboard (DESIGN.md):
 * Anybody (condensed caps for names, titles and times) and Public Sans (everything
 * read or operated). Self-hosted, slimmed copies (scripts/slim-fonts.py: Latin-1,
 * Anybody wght 700-800 at a pinned width of 74, Public Sans wght 400-700), ~38 KB together.
 *
 * `optional`: the preloaded file is used when it arrives within the block period,
 * otherwise the metric-matched fallback stays for this visit and the real font is
 * cached for the next one, so a late font never reflows the headline.
 */
export const anybody = localFont({
  src: "./anybody.woff2",
  weight: "700 800",
  style: "normal",
  display: "optional",
  variable: "--font-anybody",
  fallback: ["Arial Narrow", "sans-serif"],
});

export const publicSans = localFont({
  src: "./public-sans.woff2",
  weight: "400 700",
  display: "optional",
  variable: "--font-public",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});
