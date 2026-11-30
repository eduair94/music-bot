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
 * Imports are relative (no "@/") so vitest can load this file without aliases.
 */

import { FLEET_FREE_INSTANCES } from "../../../shared/fleet";
import { FOUNDER_PRICE_USD } from "../../../shared/links";
import { LANGUAGE_COUNT } from "../lib/site";
import { SRC, type Note, type Source } from "./comparison";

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
  /** What happened to the bot (or what it is), each with a source. */
  facts: Note[];
  /** When the reader may be better served elsewhere. Honest, one paragraph. */
  otherwise: string;
  faq: FaqItem[];
}

/** The rows every page shares: Bypass's answer to what a music bot is for. */
export const needs: NeedRow[] = [
  {
    need: "Type a song name or paste a link and hear it in your voice channel",
    bypass: "/play takes a name or a YouTube, Spotify, SoundCloud, Apple Music or Deezer link, and joins your channel.",
    guide: "play",
  },
  {
    need: "Control playback without typing",
    bypass: "Buttons under the now-playing card: pause, skip, previous, loop, shuffle, volume, lyrics, save.",
    guide: "nowplaying",
  },
  {
    need: "Keep music going when the queue ends",
    bypass: "/autoplay adds related songs; /radio starts a non-stop station by genre.",
    guide: "autoplay",
  },
  {
    need: "Lyrics",
    bypass: "/lyrics or the Lyrics button, with synced lines when the song has them.",
    guide: "lyrics",
  },
  {
    need: "Bring your playlists",
    bypass: "/collections import takes a Spotify, YouTube, Deezer or Apple Music playlist link and saves it to play later.",
  },
  {
    need: "Music in more than one voice channel",
    bypass: `${FLEET_FREE_INSTANCES} free bots per server (Bypass and Bypass 2 to ${FLEET_FREE_INSTANCES}), each with its own channel and queue.`,
  },
  {
    need: "Run it from a browser",
    bypass: "The web dashboard has a live player and queue for each bot, a permission editor and every server setting.",
  },
  {
    need: "Stay in the channel all day",
    bypass: `/247 with the Founder tier (USD ${FOUNDER_PRICE_USD} a month), a support-server boost, or for 12 hours after a vote.`,
    guide: "247",
  },
];

/** Shared answers, appended to each page's own questions. */
const commonFaq: FaqItem[] = [
  {
    q: "Is Bypass free?",
    a: `Yes. Playing music, the buttons, lyrics, autoplay, radio and the dashboard are free, on ${FLEET_FREE_INSTANCES} bots per server. The optional Founder tier (USD ${FOUNDER_PRICE_USD} a month on Patreon) adds 24/7 and higher audio quality; a vote unlocks both for 12 hours.`,
  },
  {
    q: "What permissions does it ask for?",
    a: "Ten, and no Administrator or moderation permissions: reading and sending messages where it is used, and connecting and speaking in voice. The install page explains each one.",
  },
  {
    q: "How big is Bypass?",
    a: "Small and new: about 25 servers in November 2026. The status page shows the live count. Its code is public on GitHub.",
  },
];

export const alternatives: Alternative[] = [
  {
    slug: "rythm",
    name: "Rythm",
    title: "Rythm alternative: a free Discord music bot",
    description:
      "Rythm the bot shut down in 2021 and came back as a group-listening service. If you want a bot that joins your voice channel and plays what you type, try Bypass.",
    h1: "Looking for a Rythm alternative?",
    status: "Bot shut down Sept 2021 · relaunched as a listening service in 2024",
    lede: "Rythm was a bot you added to your server, then typed a song and it played. That bot went offline in 2021. Rythm is back, in a different form. If what you miss is the bot, Bypass is that kind of bot.",
    facts: [
      {
        text: "Rythm shut down on 15 September 2021 after a cease and desist from Google, which said it broke YouTube's terms of service.",
        source: S.rythmShutdown,
      },
      {
        text: "It returned in June 2024 inside Discord as an activity with its own player, a licensed catalogue, a free option and a paid tier.",
        source: S.rythmReturn,
      },
      {
        text: "Its terms describe it as “an online group listening and communication service” with listening sessions.",
        source: S.rythmTerms,
      },
    ],
    otherwise:
      "If you want to listen together inside a Discord activity, with a licensed catalogue and its own app, today's Rythm is built for that. Bypass is a classic bot: it joins the voice channel and plays what anyone with permission asks for.",
    faq: [
      {
        q: "Is Rythm still a Discord bot?",
        a: "The original bot went offline in September 2021. Since June 2024 Rythm runs as a group-listening service inside Discord. See the sources on this page for what it offers today.",
      },
      {
        q: "Do Rythm commands work in Bypass?",
        a: "Bypass uses slash commands. The common ones have the same names: /play, /skip, /queue, /loop, /shuffle, /lyrics, /volume. There is no message prefix.",
      },
    ],
  },
  {
    slug: "groovy",
    name: "Groovy",
    title: "Groovy alternative: a free Discord music bot",
    description:
      "Groovy ended its service in 2021 and has not come back. Bypass is a free Discord music bot with slash commands, playback buttons, lyrics and a web dashboard.",
    h1: "Looking for a Groovy alternative?",
    status: "Ended its service in August 2021",
    lede: "Groovy went offline in 2021 and its site still says the service has ended. If your server never replaced it, Bypass covers what a music bot is for: play, queue, loop, lyrics and a player everyone can use.",
    facts: [
      {
        text: "Groovy shut down on 30 August 2021 after a cease and desist from YouTube.",
        source: S.groovyShutdown,
      },
      {
        text: "groovy.bot still says “Groovy has ended its service” and does not announce a return.",
        source: S.groovySite,
      },
    ],
    otherwise:
      "Groovy was in millions of servers. If a long track record matters most to you, larger bots such as Jockie Music have been running for years; our comparison page lists them with sources. Bypass is newer and smaller.",
    faq: [
      {
        q: "Is Groovy coming back?",
        a: "Its website says the service has ended and does not announce a relaunch. We will update this page if that changes.",
      },
      {
        q: "Do Groovy commands work in Bypass?",
        a: "Bypass uses slash commands, so you type / and pick from the list. /play, /skip, /queue, /loop, /shuffle, /lyrics and /volume work as you would expect.",
      },
    ],
  },
  {
    slug: "fredboat",
    name: "FredBoat",
    title: "FredBoat alternative: FredBoat was retired",
    description:
      "FredBoat was retired in June 2026. Bypass is a free Discord music bot: slash commands, playback buttons, lyrics, autoplay, radio and four free bots per server.",
    h1: "FredBoat was retired. Here is an alternative.",
    status: "Retired in June 2026",
    lede: "The FredBoat team retired the bot in June 2026. If your server relied on it, Bypass can take over in a minute: add it, join a voice channel, type /play.",
    facts: [
      {
        text: "The FredBoat team announced on its official subreddit on 2 June 2026 that FredBoat has been retired.",
        source: SRC.fredboatRetired,
      },
    ],
    otherwise:
      "If you need a bot with years of history in millions of servers, look at the larger bots on our comparison page. Bypass is new, small and actively developed.",
    faq: [
      {
        q: "Is FredBoat gone for good?",
        a: "The FredBoat team announced it as retired on 2 June 2026. Check their subreddit, linked on this page, for anything newer.",
      },
      {
        q: "Can I bring my FredBoat playlists?",
        a: "If the playlist also lives on Spotify, YouTube, Deezer or Apple Music, /collections import saves it in Bypass from its link.",
      },
    ],
  },
  {
    slug: "hydra",
    name: "Hydra",
    title: "Hydra music alternative: Hydra dropped music",
    description:
      "Hydra removed its music features in February 2023. Bypass is a free Discord music bot with slash commands, buttons, lyrics, radio and a web dashboard.",
    h1: "Hydra stopped playing music. Bypass still does.",
    status: "No music since February 2023",
    lede: "Hydra kept going as a server bot but removed every music feature in 2023. If you still want music in your voice channels, add Bypass next to it: they don't overlap.",
    facts: [
      {
        text: "Hydra removed all music features on 7 February 2023, after a letter from YouTube's legal team.",
        source: SRC.hydraArticle,
      },
      {
        text: "Its premium plans now cover levels, welcome messages, reaction roles and the message builder.",
        source: SRC.hydraPremium,
      },
    ],
    otherwise:
      "Keep Hydra for what it does now. Bypass only does music, so the two can sit in the same server without stepping on each other.",
    faq: [
      {
        q: "Can I use Bypass and Hydra in the same server?",
        a: "Yes. Hydra no longer plays music and Bypass does nothing else, so their commands don't clash.",
      },
    ],
  },
  {
    slug: "jockie-music",
    name: "Jockie Music",
    title: "Jockie Music alternative: Bypass compared",
    description:
      "Jockie Music vs Bypass: free bots per server, 24/7, web dashboard and sources, each claim linked to its source. See which Discord music bot fits your server.",
    h1: "Jockie Music alternative: how Bypass compares",
    status: "Active, one of the largest music bots",
    lede: "Jockie Music is active and very large. You may still want a second option, for a web player you can use from a browser or for a different way to unlock 24/7. Here are the facts on both, with sources.",
    facts: [
      {
        text: "Four free Jockie bots act as one: they answer the same prefix, and when one is in use the next one joins.",
        source: SRC.jockieFaq,
      },
      {
        text: "Its premium works through Patreon boosts. The USD 5 a month tier gives 5 boosts; 5 boosts on a server unlock 24/7.",
        source: SRC.jockiePatreon,
      },
      {
        text: "Its FAQ lists Spotify, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch, Mixcloud, Newgrounds, direct audio links and over 20,000 radio stations.",
        source: SRC.jockieFaq,
      },
      {
        text: "Discord's App Directory lists it in about 10.4 million servers.",
        source: SRC.jockieDirectory,
      },
    ],
    otherwise:
      `Jockie Music has a much longer record and more sources, Tidal, Bandcamp, Twitch and thousands of radio stations among them. If those matter, it may suit you better. Bypass leans on its web dashboard, and unlocks 24/7 with a vote, a support-server boost or its USD ${FOUNDER_PRICE_USD} Founder tier.`,
    faq: [
      {
        q: "Can I run Bypass next to Jockie Music?",
        a: "Yes. Both use separate commands; Bypass only answers slash commands, so nothing clashes.",
      },
    ],
  },
];

export function getAlternative(slug: string): Alternative | undefined {
  return alternatives.find((a) => a.slug === slug);
}

/** Every question on a page: its own first, then the shared ones. */
export function faqFor(alt: Alternative): FaqItem[] {
  return [...alt.faq, ...commonFaq];
}

/** One-line Bypass summary for the hub page. */
export const bypassSummary = `A free Discord music bot: slash commands, playback buttons, lyrics, autoplay and radio, ${FLEET_FREE_INSTANCES} bots per server, a web dashboard and ${LANGUAGE_COUNT} languages.`;
