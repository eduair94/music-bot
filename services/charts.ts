/**
 * Spotify charts as playable collections: the daily Top 200 (first N songs)
 * and Viral 50 of 72 markets plus Global, from our Spotify data API.
 *
 * A chart is addressed by its public page on our API's site,
 * https://spotify.checkleaked.cc/charts/<country>[/viral] (?top=N), so the
 * same link works in /play, /charts builds it, and the "From the playlist"
 * line links people to the full chart with streams and movement.
 */
import type { BridgedSong, BridgeResult } from "./linkBridge";
import { spotifyData, SPOTIFY_DATA_SITE } from "./spotifyData";

export type ChartKind = "top" | "viral";

export interface ChartMarket {
  /** API country: ISO 3166-1 alpha-2 (lowercase) or "global". */
  code: string;
  /** Path segment of the chart page on spotify.checkleaked.cc. */
  slug: string;
  /** English name. */
  name: string;
}

// Spotify Charts markets with data on our API (2026-11-30: ad, cy, mc and mt answer NOT_FOUND).
const MARKET_ROWS = `global global Global
ae united-arab-emirates United Arab Emirates
ar argentina Argentina
at austria Austria
au australia Australia
be belgium Belgium
bg bulgaria Bulgaria
bo bolivia Bolivia
br brazil Brazil
by belarus Belarus
ca canada Canada
ch switzerland Switzerland
cl chile Chile
co colombia Colombia
cr costa-rica Costa Rica
cz czech-republic Czech Republic
de germany Germany
dk denmark Denmark
do dominican-republic Dominican Republic
ec ecuador Ecuador
ee estonia Estonia
eg egypt Egypt
es spain Spain
fi finland Finland
fr france France
gb united-kingdom United Kingdom
gr greece Greece
gt guatemala Guatemala
hk hong-kong Hong Kong
hn honduras Honduras
hu hungary Hungary
id indonesia Indonesia
ie ireland Ireland
il israel Israel
in india India
is iceland Iceland
it italy Italy
jp japan Japan
kr south-korea South Korea
kz kazakhstan Kazakhstan
lt lithuania Lithuania
lu luxembourg Luxembourg
lv latvia Latvia
ma morocco Morocco
mx mexico Mexico
my malaysia Malaysia
ng nigeria Nigeria
ni nicaragua Nicaragua
nl netherlands Netherlands
no norway Norway
nz new-zealand New Zealand
pa panama Panama
pe peru Peru
ph philippines Philippines
pk pakistan Pakistan
pl poland Poland
pt portugal Portugal
py paraguay Paraguay
ro romania Romania
sa saudi-arabia Saudi Arabia
se sweden Sweden
sg singapore Singapore
sk slovakia Slovakia
sv el-salvador El Salvador
th thailand Thailand
tr turkey Turkey
tw taiwan Taiwan
ua ukraine Ukraine
us united-states United States
uy uruguay Uruguay
ve venezuela Venezuela
vn vietnam Vietnam
za south-africa South Africa`;

export const CHART_MARKETS: ChartMarket[] = MARKET_ROWS.split("\n").map((row) => {
  const [code, slug, ...name] = row.trim().split(" ");
  return { code, slug, name: name.join(" ") };
});

const BY_CODE = new Map(CHART_MARKETS.map((m) => [m.code, m]));
const BY_SLUG = new Map(CHART_MARKETS.map((m) => [m.slug, m]));

export const DEFAULT_CHART_SIZE = 50;
export const MAX_CHART_SIZE = 100;
const VIRAL_SIZE = 50;

export function marketByCode(code: string | null | undefined): ChartMarket | null {
  return code ? BY_CODE.get(code.toLowerCase()) ?? null : null;
}

/** 🇦🇷 for "ar", 🌍 for global. */
export function flagOf(code: string): string {
  if (code === "global" || code.length !== 2) return "🌍";
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** A market's name in a Discord locale ("es-ES" → "Estados Unidos"), English as fallback. */
export function marketName(market: ChartMarket, locale?: string | null): string {
  if (market.code === "global" || !locale) return market.name;
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(market.code.toUpperCase()) ?? market.name;
  } catch {
    return market.name;
  }
}

// Discord locales without a region → their main Spotify market.
const LANGUAGE_MARKETS: Record<string, string> = {
  ja: "jp", ko: "kr", de: "de", fr: "fr", it: "it", nl: "nl", pl: "pl", tr: "tr", uk: "ua", vi: "vn", th: "th",
  id: "id", da: "dk", no: "no", fi: "fi", cs: "cz", el: "gr", hu: "hu", ro: "ro", bg: "bg", hi: "in", he: "il", lt: "lt"
};

/** The chart market a Discord locale points to ("pt-BR" → br, "ja" → jp), or null. */
export function marketForLocale(locale: string | null | undefined): ChartMarket | null {
  if (!locale) return null;
  const [lang, region] = locale.split("-");
  if (region && /^[A-Za-z]{2}$/.test(region)) {
    const byRegion = marketByCode(region);
    if (byRegion) return byRegion;
  }
  return marketByCode(LANGUAGE_MARKETS[lang?.toLowerCase() ?? ""]);
}

/** Markets whose code, English or local name starts with (or contains) the text, best first. */
export function searchMarkets(text: string, locale?: string | null, limit = 25): ChartMarket[] {
  const q = text.trim().toLowerCase();
  if (!q) return CHART_MARKETS.slice(0, limit);
  const scored = CHART_MARKETS.map((m) => {
    const names = [m.code, m.name.toLowerCase(), marketName(m, locale).toLowerCase()];
    const score = names.some((n) => n === q) ? 0 : names.some((n) => n.startsWith(q)) ? 1 : names.some((n) => n.includes(q)) ? 2 : 9;
    return { m, score };
  }).filter((s) => s.score < 9);
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map((s) => s.m);
}

/** The market a typed country names (code, or English/local name), or null. */
export function resolveMarket(typed: string, locale?: string | null): ChartMarket | null {
  const text = typed.trim();
  if (!text) return null;
  return marketByCode(text) ?? searchMarkets(text, locale, 1)[0] ?? null;
}

/** The market a server or member most likely wants: their Discord language's, else Global. */
export function defaultMarket(...locales: (string | null | undefined)[]): ChartMarket {
  for (const locale of locales) {
    const market = marketForLocale(locale);
    if (market) return market;
  }
  return BY_CODE.get("global")!;
}

/**
 * Country suggestions for a `country` option: with an empty box, the
 * member's own market (from their Discord language), the server's, and
 * Global first; otherwise markets whose code or name (English or theirs)
 * matches what they typed.
 */
export function countryChoices(typed: string, locale?: string | null, guildLocale?: string | null): { name: string; value: string }[] {
  const focused = typed.trim();
  let markets = searchMarkets(focused, locale);
  if (!focused) {
    const first = [marketForLocale(locale), marketForLocale(guildLocale), marketByCode("global")].filter(
      (m, i, all): m is ChartMarket => Boolean(m) && all.indexOf(m) === i
    );
    markets = [...first, ...CHART_MARKETS.filter((m) => !first.includes(m))];
  }
  return markets.slice(0, 25).map((m) => ({ name: `${flagOf(m.code)} ${marketName(m, locale)}`.slice(0, 100), value: m.code }));
}

export function clampChartSize(kind: ChartKind, size?: number | null): number {
  const max = kind === "viral" ? VIRAL_SIZE : MAX_CHART_SIZE;
  return Math.min(max, Math.max(1, Math.round(size ?? (kind === "viral" ? VIRAL_SIZE : DEFAULT_CHART_SIZE))));
}

/** https://spotify.checkleaked.cc/charts/argentina[/viral][?top=N] */
export function chartUrl(code: string, kind: ChartKind = "top", size?: number | null): string {
  const market = marketByCode(code) ?? BY_CODE.get("global")!;
  const n = clampChartSize(kind, size);
  const base = `${SPOTIFY_DATA_SITE}/charts/${market.slug}${kind === "viral" ? "/viral" : ""}`;
  return n === clampChartSize(kind) ? base : `${base}?top=${n}`;
}

/** The chart a spotify.checkleaked.cc/charts link names (slug or code, optional /viral, ?top=N), or null. */
export function parseChartUrl(url: URL): { market: ChartMarket; kind: ChartKind; size: number } | null {
  if (url.hostname !== new URL(SPOTIFY_DATA_SITE).hostname) return null;
  const match = url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?charts\/([a-z0-9-]+)(\/viral)?\/?$/i);
  if (!match) return null;
  const key = match[1].toLowerCase();
  const market = BY_SLUG.get(key) ?? BY_CODE.get(key);
  if (!market) return null;
  const kind: ChartKind = match[2] ? "viral" : "top";
  const top = Number(url.searchParams.get("top"));
  return { market, kind, size: clampChartSize(kind, Number.isFinite(top) && top > 0 ? top : null) };
}

/** Chart rows' 300 px covers → the 640 px version of the same image. */
export function largeCover(url: string | undefined | null): string | null {
  if (!url) return null;
  return url.replace("ab67616d00001e02", "ab67616d0000b273");
}

export function chartRowToSong(row: any): BridgedSong | null {
  const meta = row?.trackMetadata;
  if (!meta?.trackName) return null;
  return {
    title: meta.trackName,
    artist: (meta.artists ?? []).map((a: any) => a?.name).filter(Boolean).join(", "),
    durationSec: null,
    thumbnail: largeCover(meta.displayImageUri)
  };
}

export function chartTitle(market: ChartMarket, kind: ChartKind, size: number): string {
  return `${kind === "viral" ? "Spotify Viral 50" : `Spotify Top ${size}`} · ${market.name}`;
}

/** A chart as a bridged collection (songs matched on YouTube Music when they play). */
export async function fetchChart(market: ChartMarket, kind: ChartKind, size: number, limit = size): Promise<BridgeResult | null> {
  const rows: any[] = await spotifyData(kind === "viral" ? "viral_tracks" : "top_200_tracks", {
    country: market.code,
    ...(kind === "top" ? { period: "daily" } : {})
  }, 15000);
  if (!Array.isArray(rows)) return null;
  const songs = rows
    .slice()
    .sort((a, b) => (a?.chartEntryData?.currentRank ?? 999) - (b?.chartEntryData?.currentRank ?? 999))
    .map(chartRowToSong)
    .filter((s): s is BridgedSong => s !== null)
    .slice(0, Math.min(size, limit));
  if (!songs.length) return null;
  return {
    kind: "collection",
    title: chartTitle(market, kind, songs.length),
    url: chartUrl(market.code, kind, size),
    thumbnail: songs[0].thumbnail,
    songs,
    type: "playlist"
  };
}
