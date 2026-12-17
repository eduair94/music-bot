/**
 * "Alternative to X" pages (/alternatives and /alternatives/<slug>): people
 * who look for a replacement for a music bot that stopped, changed, or that
 * they want to compare. Same rules as data/comparison.ts:
 *
 *  - Every claim about another bot links to where it comes from: the bot's
 *    own pages, its official announcement, or press coverage of it.
 *  - No opinions about other bots and no promises about Bypass's future.
 *    Bypass also streams from YouTube, so never imply it is "safer" than the
 *    bots YouTube shut down.
 *  - "What you need" rows describe Bypass commands only, never what the other
 *    bot did or lacked.
 *  - Each page says when another option may suit the reader better.
 *
 * This file holds the structure (slugs, names, sources, guide links). The
 * copy is in messages/en/alternatives.json: bots.<slug>.title / description /
 * h1 / status / lede / facts.<n> / otherwise / faq.<n>.q / .a, needs.<id>.need /
 * .bypass, commonFaq.<id>.q / .a and summary. Facts and questions are numbered
 * from 0 in page order; the labels of the sources defined here are
 * sources.<key>. The plain exports are English (sitemap, tests);
 * `localizeAlternatives(t)` gives the same data in a page's language.
 *
 * Imports are relative (no "@/") so vitest can load this file without aliases.
 */

import { FLEET_FREE_INSTANCES } from "../../../shared/fleet";
import { FOUNDER_PRICE_USD } from "../../../shared/links";
import copy from "../../messages/en/alternatives.json";
import { LANGUAGE_COUNT } from "../lib/site";
import { SRC, type Note, type Source } from "./comparison";
import { englishTranslator, type Translate } from "./translate";

/** Day the sources below were last read (ISO, UTC). */
export const alternativesCheckedOn = "2026-11-29";

const S = {
  rythmShutdown: {
    url: "https://www.digitalmusicnews.com/2021/09/13/rythm-discord-bot-shut-down-by-youtube/",
    label: "Digital Music News: Rythm shut down after a YouTube cease and desist (13 Sep 2021)",
  },
  rythmReturn: {
    url: "https://musictech.com/news/industry/rythm-music-bot-returns-discord/",
    label: "MusicTech: Rythm returns to Discord with a full UI (June 2024)",
  },
  rythmTerms: {
    url: "https://rythm.fm/terms-of-service",
    label: "Rythm terms of service (last updated 31 May 2024)",
  },
  groovyShutdown: {
    url: "https://www.engadget.com/groovy-bot-discord-youtube-music-145236619.html",
    label: "Engadget: Groovy goes offline after YouTube crackdown (Aug 2021)",
  },
  groovySite: { url: "https://groovy.bot/", label: "groovy.bot: “Groovy has ended its service”" },
} satisfies Record<string, Source>;

export interface NeedRow {
  /** Catalog key: needs.<id>. */
  id: string;
  /** What a server wants from a music bot, in plain words. */
  need: string;
  /** How Bypass does it. */
  bypass: string;
  /** Command guide slug under /commands, when there is one. */
  guide?: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface Alternative {
  slug: string;
  /** The bot's name as people search for it. */
  name: string;
  /** <title>, under 60 characters. */
  title: string;
  /** Meta description, under 160 characters. */
  description: string;
  h1: string;
  /** Status chip under the H1. */
  status: string;
  lede: string;
  /** What happened to the bot (or what it is), each with a source; `id` is its n under bots.<slug>.facts. */
  facts: Note[];
  /** When the reader may be better served elsewhere. Honest, one paragraph. */
  otherwise: string;
  faq: FaqItem[];
}

/** Values the copy interpolates ({freeBots}, {price}, {languages}). */
const VALUES = { freeBots: FLEET_FREE_INSTANCES, price: FOUNDER_PRICE_USD, languages: LANGUAGE_COUNT };

/** The rows every page shares, in order: Bypass's answer to what a music bot is for. */
const NEED_ROWS: { id: keyof typeof copy.needs; guide?: string }[] = [
  { id: "play", guide: "play" },
  { id: "buttons", guide: "nowplaying" },
  { id: "autoplay", guide: "autoplay" },
  { id: "lyrics", guide: "lyrics" },
  { id: "playlists" },
  { id: "channels" },
  { id: "browser" },
  { id: "allDay", guide: "247" },
  { id: "modules" },
];

/** Shared answers, appended to each page's own questions. */
const COMMON_FAQ: (keyof typeof copy.commonFaq)[] = ["free", "permissions", "size"];

/** One page per bot: its name and the source of each fact (facts.<n>), in order. */
const BOTS: { slug: keyof typeof copy.bots; name: string; sources: Source[] }[] = [
  { slug: "rythm", name: "Rythm", sources: [S.rythmShutdown, S.rythmReturn, S.rythmTerms] },
  { slug: "groovy", name: "Groovy", sources: [S.groovyShutdown, S.groovySite] },
  { slug: "fredboat", name: "FredBoat", sources: [SRC.fredboatRetired] },
  { slug: "hydra", name: "Hydra", sources: [SRC.hydraArticle, SRC.hydraPremium] },
  {
    slug: "jockie-music",
    name: "Jockie Music",
    sources: [SRC.jockieFaq, SRC.jockiePatreon, SRC.jockieFaq, SRC.jockieDirectory],
  },
];

export interface AlternativesCopy {
  alternatives: Alternative[];
  needs: NeedRow[];
  /** Questions every page ends with. */
  commonFaq: FaqItem[];
  /** One-line Bypass summary for the hub page. */
  bypassSummary: string;
}

const OWN_SOURCES = new Map<Source, string>(Object.entries(S).map(([key, source]) => [source, key]));

/**
 * Every page in a page's language: pass a translator for the alternatives
 * namespace, e.g. `asTranslate(await getTranslations("alternatives"))`.
 * `sourceLabel` translates the labels of the comparison's shared sources
 * (data/comparison.ts SRC); without it they stay in English.
 */
export function localizeAlternatives(
  t: Translate,
  sourceLabel?: (source: Source) => string | undefined
): AlternativesCopy {
  const tv = (key: string) => t(key, VALUES);
  const localizeSource = (source: Source): Source => {
    const own = OWN_SOURCES.get(source);
    const label = own ? t(`sources.${own}`) : sourceLabel?.(source);
    return label && label !== source.label ? { ...source, label } : source;
  };
  return {
    alternatives: BOTS.map(({ slug, name, sources }) => {
      const key = `bots.${slug}`;
      return {
        slug,
        name,
        title: tv(`${key}.title`),
        description: tv(`${key}.description`),
        h1: tv(`${key}.h1`),
        status: tv(`${key}.status`),
        lede: tv(`${key}.lede`),
        facts: sources.map((source, n) => ({
          id: String(n),
          text: tv(`${key}.facts.${n}`),
          source: localizeSource(source),
        })),
        otherwise: tv(`${key}.otherwise`),
        faq: Object.keys(copy.bots[slug].faq).map((n) => ({ q: tv(`${key}.faq.${n}.q`), a: tv(`${key}.faq.${n}.a`) })),
      };
    }),
    needs: NEED_ROWS.map(({ id, guide }) => ({
      id,
      need: tv(`needs.${id}.need`),
      bypass: tv(`needs.${id}.bypass`),
      ...(guide && { guide }),
    })),
    commonFaq: COMMON_FAQ.map((id) => ({ q: tv(`commonFaq.${id}.q`), a: tv(`commonFaq.${id}.a`) })),
    bypassSummary: tv("summary"),
  };
}

const english = localizeAlternatives(englishTranslator("alternatives", copy));

export const alternatives: Alternative[] = english.alternatives;

/** The rows every page shares: Bypass's answer to what a music bot is for. */
export const needs: NeedRow[] = english.needs;

export function getAlternative(slug: string, list: Alternative[] = alternatives): Alternative | undefined {
  return list.find((a) => a.slug === slug);
}

/** Every question on a page: its own first, then the shared ones (pass the translated ones from localizeAlternatives). */
export function faqFor(alt: Alternative, common: FaqItem[] = english.commonFaq): FaqItem[] {
  return [...alt.faq, ...common];
}

/** One-line Bypass summary for the hub page. */
export const bypassSummary = english.bypassSummary;
