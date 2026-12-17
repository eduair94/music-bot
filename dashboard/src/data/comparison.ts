/**
 * Discord music bot comparison, read by the home table
 * (components/landing/Comparison.tsx) and the /compare page.
 *
 * Rules (PRODUCT.md, "True claims only"):
 *  - A competitor cell says only what that bot publishes about itself (its
 *    website, docs, premium or Patreon page) or what Discord's App Directory
 *    shows for it, and carries the URL it came from. No reviews, no third-party
 *    lists, no opinions.
 *  - `value: null` means we did not find it on those pages. It renders as
 *    "Not stated", never as "No".
 *  - Bypass cells come from our own code and pricing: shared/fleet.ts (free
 *    instances), shared/links.ts (Founder price), services/audioEncoder.ts
 *    (128 kbps standard, 256 kbps ceiling for Premium, a vote or a boost), the
 *    README (sources, 24/7), modules/registry.ts (feature modules). Never 320 kbps, never 256 for free users, no
 *    "unlimited", no server count above the real one. The priority queue is a
 *    Founder perk only (utils/queueOrder.ts).
 *  - Re-check every URL when anything here changes, and move `checkedOn` with it.
 *
 * The English text here also feeds the site assistant (lib/assistant/knowledge.ts).
 * The site renders the translated copy from messages/en/landing.json
 * (landing.compareData), keyed by the ids below, with COMPARE_VALUES filled in;
 * comparison.test.ts checks that the English catalog says the same as this file.
 *
 * Imports are relative (no "@/") so vitest can load this file without aliases.
 */

import { FLEET_FREE_INSTANCES } from "../../../shared/fleet";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL } from "../../../shared/links";
import { GITHUB_URL, LANGUAGE_COUNT } from "../lib/site";

/** Day every competitor source below was last read (ISO, UTC). */
export const checkedOn = "2026-12-17";

const day = new Date(`${checkedOn}T00:00:00Z`);
/** "17 Dec 2026" */
export const checkedOnShort = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
}).format(day);
/** "17 December 2026" */
export const checkedOnLong = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(day);

export interface Source {
  /** Key of the translated label: landing.compareData.sources.<id>. */
  id?: SourceId;
  url: string;
  label: string;
}

export interface Cell {
  /** What the source says, in our words; null when the vendor's pages don't say. */
  value: string | null;
  /** Required for every competitor cell with a value. Bypass cells use internal facts. */
  source?: Source;
}

export type ColumnKey = "freeBots" | "paidFrom" | "alwaysOn" | "web" | "audio" | "sources" | "beyondMusic" | "servers";

export interface Column {
  key: ColumnKey;
  label: string;
  /** One line under the label on /compare. */
  hint?: string;
  /** Shown in the short table on the home page. */
  home: boolean;
}

export interface Note {
  /** Key of the translated text: landing.compareData.bots.<bot>.notes.<id> (or retired.<bot>.notes.<id>). */
  id: string;
  text: string;
  source?: Source;
}

export type BotId = "bypass" | "jockie-music" | "uzox" | "green-bot";
export type RetiredBotId = "fredboat" | "hydra";

export interface Bot {
  id: BotId;
  name: string;
  isBypass: boolean;
  cells: Record<ColumnKey, Cell>;
  /** Who it suits, one or two sentences built from the sourced cells and notes (/compare intro). */
  fit: string;
  /** Short, sourced notes for the bot's section on /compare. */
  notes: Note[];
}

export interface RetiredBot {
  id: RetiredBotId;
  name: string;
  status: string;
  notes: Note[];
}

export const columns: Column[] = [
  {
    key: "freeBots",
    label: "Free bots per server",
    hint: "Separate bots that play in different voice channels of one server at the same time.",
    home: true,
  },
  { key: "paidFrom", label: "Paid plans from", hint: "Lowest listed price, USD, before tax.", home: true },
  { key: "web", label: "On the web", home: true },
  { key: "audio", label: "Audio quality, as stated", hint: "Only figures the vendor publishes.", home: true },
  { key: "alwaysOn", label: "24/7 mode", hint: "Staying in voice when everyone has left.", home: false },
  { key: "sources", label: "Music sources, as listed", home: false },
  {
    key: "beyondMusic",
    label: "Beyond music, as listed",
    hint: "Other features the same bot lists, such as moderation, tickets or games.",
    home: false,
  },
  {
    key: "servers",
    label: "Servers",
    hint: "Discord App Directory figure on the check date. Bypass: our live count.",
    home: false,
  },
];

export const homeColumns: Column[] = columns.filter((c) => c.home);

/** Translated source labels (landing.compareData.sources). */
export type SourceId =
  | "jockieSite"
  | "jockieFaq"
  | "jockiePatreon"
  | "jockieDirectory"
  | "uzoxHome"
  | "uzoxBots"
  | "uzoxPremium"
  | "uzox247"
  | "uzoxDirectory"
  | "greenHome"
  | "greenMusic"
  | "greenPremium"
  | "greenDirectory"
  | "fredboatRetired"
  | "fredboatSite"
  | "hydraArticle"
  | "hydraPremium"
  | "bypassGithub"
  | "bypassPatreon";

export const SRC = {
  jockieSite: { id: "jockieSite", url: "https://www.jockiemusic.com/", label: "jockiemusic.com" },
  jockieFaq: { id: "jockieFaq", url: "https://www.jockiemusic.com/faq", label: "Jockie Music FAQ" },
  jockiePatreon: {
    id: "jockiePatreon",
    url: "https://www.patreon.com/cw/Jockie/membership",
    label: "Jockie Music on Patreon: membership tiers",
  },
  jockieDirectory: {
    id: "jockieDirectory",
    url: "https://discord.com/discovery/applications/411916947773587456",
    label: "Discord App Directory: Jockie Music",
  },
  uzoxHome: { id: "uzoxHome", url: "https://uzox.xyz/", label: "uzox.xyz home page" },
  uzoxBots: { id: "uzoxBots", url: "https://uzox.xyz/bots", label: "Uzox: more music bots for your server" },
  uzoxPremium: { id: "uzoxPremium", url: "https://uzox.xyz/premium", label: "Uzox Pro plans" },
  uzox247: { id: "uzox247", url: "https://uzox.xyz/24-7-discord-music-bot", label: "Uzox: 24/7 music bot" },
  uzoxDirectory: {
    id: "uzoxDirectory",
    url: "https://discord.com/discovery/applications/760027263046909992",
    label: "Discord App Directory: Uzox",
  },
  greenHome: { id: "greenHome", url: "https://green-bot.app/", label: "green-bot.app home page" },
  greenMusic: { id: "greenMusic", url: "https://green-bot.app/features/music", label: "Green-bot: music features" },
  greenPremium: { id: "greenPremium", url: "https://green-bot.app/premium", label: "Green-bot: Premium and Custom Bot plans" },
  greenDirectory: {
    id: "greenDirectory",
    url: "https://discord.com/discovery/applications/783708073390112830",
    label: "Discord App Directory: Green-bot",
  },
  fredboatRetired: {
    id: "fredboatRetired",
    url: "https://www.reddit.com/r/FredBoat/comments/1tutnoe/fredboat_has_been_retired/",
    label: "r/FredBoat: “Fredboat has been retired” (FredBoat Team, 2 Jun 2026)",
  },
  fredboatSite: { id: "fredboatSite", url: "https://fredboat.com/", label: "fredboat.com (did not load on the check date)" },
  hydraArticle: {
    id: "hydraArticle",
    url: "https://hydra.bot/articles/why-is-hydra-dropping-music-features",
    label: "Hydra: “Why is Hydra dropping all music features immediately?” (1 Feb 2023)",
  },
  hydraPremium: { id: "hydraPremium", url: "https://hydra.bot/premium", label: "Hydra Premium" },
} satisfies Record<string, Source & { id: SourceId }>;

/** Discord App Directory server counts on the check date. */
const JOCKIE_SERVERS = "10.5 million";
const UZOX_SERVERS = "548,000";
const GREEN_SERVERS = "1.48 million";

const bypass: Bot = {
  id: "bypass",
  name: "Bypass",
  isBypass: true,
  cells: {
    freeBots: { value: `${FLEET_FREE_INSTANCES} (Bypass and Bypass 2 to ${FLEET_FREE_INSTANCES})` },
    paidFrom: { value: `USD ${FOUNDER_PRICE_USD}/month (Founder, on Patreon)` },
    web: { value: "Dashboard with a live player and queue for each bot, visual permissions and every setting" },
    audio: { value: "128 kbps; up to 256 kbps with Premium, a vote or a support-server boost" },
    alwaysOn: { value: "With Founder or a support-server boost, or for 12 hours after a vote" },
    sources: {
      value:
        "YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch, Mixcloud, internet radio, podcasts, audio files and direct links",
    },
    beyondMusic: {
      value:
        "Optional modules: moderation, economy, server ranks, tickets, giveaways, starboard, invite counts, temporary voice rooms, AI characters and music games in a Discord Activity",
    },
    servers: { value: "About 25 (live count on the status page)" },
  },
  fit: `Servers that play music in more than one voice channel and want to run it from a browser: ${FLEET_FREE_INSTANCES} free bots, a live player and queue for each one in the dashboard, and permissions you can see and change without commands. Premium, a vote or a support-server boost raises audio from 128 kbps to up to 256 kbps. Moderation, an economy, tickets, giveaways and more come in the same bot, and each can be turned off.`,
  notes: [
    {
      id: "freeBots",
      text: `${FLEET_FREE_INSTANCES} bots per server for free: Bypass plus Bypass 2, 3 and 4. Each one plays in its own voice channel with its own queue.`,
    },
    {
      id: "dashboard",
      text: "The web dashboard has a live player and queue for every bot in the server, a permission editor that shows who can do what, and every server setting.",
    },
    {
      id: "audio",
      text: `Audio goes out at 128 kbps. Premium (the Founder tier, USD ${FOUNDER_PRICE_USD} a month, ${FOUNDER_SPOTS} spots), a vote or a support-server boost raises it to up to 256 kbps.`,
    },
    {
      id: "sources",
      text: "It plays YouTube, SoundCloud, Bandcamp, Vimeo, Twitch (live channels, videos and clips) and Mixcloud links; Spotify, Apple Music, Deezer and Tidal links, matched on YouTube Music; internet radio with /station, podcasts with /podcast, and direct links to audio files, Icecast or SHOUTcast streams and M3U or PLS radios.",
    },
    {
      id: "modules",
      text: "Beyond music, optional modules add moderation with numbered cases and a mod log, an economy whose coins have no cash value, server ranks and leaderboards, tickets, giveaways, a starboard, invite counts, temporary voice rooms, AI characters and music games in a Discord Activity. Admins turn each one off with /settings modules or on the dashboard.",
    },
    { id: "languages", text: `The bot speaks ${LANGUAGE_COUNT} languages.` },
    {
      id: "small",
      text: "Bypass is new and small: about 25 servers in November 2026, and its feature modules arrived in December 2026. Its code is public on GitHub under the MIT license.",
    },
  ],
};

const jockie: Bot = {
  id: "jockie-music",
  name: "Jockie Music",
  isBypass: false,
  cells: {
    freeBots: { value: "4 (more with Patreon boosts)", source: SRC.jockieFaq },
    paidFrom: { value: "USD 5/month (Patreon, 5 boosts)", source: SRC.jockiePatreon },
    web: { value: "Web dashboard with listening statistics", source: SRC.jockiePatreon },
    audio: { value: null },
    alwaysOn: { value: "Needs 5 boosts on the server", source: SRC.jockieFaq },
    sources: {
      value:
        "Spotify, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch, Mixcloud, Newgrounds, 20,000+ radio stations, direct audio links",
      source: SRC.jockieFaq,
    },
    beyondMusic: { value: "Guess the song, a music game", source: SRC.jockieFaq },
    servers: { value: JOCKIE_SERVERS, source: SRC.jockieDirectory },
  },
  fit: `The largest bot in this table, in about ${JOCKIE_SERVERS} servers on Discord's App Directory, with a long source list: Tidal, Bandcamp, Twitch and over 20,000 radio stations among them.`,
  notes: [
    {
      id: "fourBots",
      text: "Four free bots act as one: they answer the same prefix, and when one is in use the next one joins.",
      source: SRC.jockieFaq,
    },
    {
      id: "boosts",
      text: "Premium works through Patreon boosts. The USD 5 a month tier gives 5 boosts; on a server, 2 boosts unlock audio filters and 5 unlock 24/7 for all four bots plus one premium bot.",
      source: SRC.jockiePatreon,
    },
    {
      id: "sources",
      text: "Its FAQ lists Spotify, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch, Mixcloud, Newgrounds, direct audio links and over 20,000 radio stations.",
      source: SRC.jockieFaq,
    },
    { id: "permissions", text: "Permissions such as a DJ role are set with its permission commands.", source: SRC.jockieFaq },
    {
      id: "game",
      text: "Its FAQ describes guess the song: 30 seconds of a song, points for the title, the artist and the collaborators, 20 rounds a game.",
      source: SRC.jockieFaq,
    },
    { id: "dashboard", text: "The site links a dashboard; the Patreon tiers describe listening statistics on it.", source: SRC.jockieSite },
    { id: "servers", text: `Discord's App Directory lists it in ${JOCKIE_SERVERS} servers.`, source: SRC.jockieDirectory },
  ],
};

const uzox: Bot = {
  id: "uzox",
  name: "Uzox",
  isBypass: false,
  cells: {
    freeBots: { value: "4 (Pro bots with server plans)", source: SRC.uzoxBots },
    paidFrom: { value: "USD 3.99/month (Pro)", source: SRC.uzoxPremium },
    web: { value: "Web dashboard", source: SRC.uzoxPremium },
    audio: { value: null },
    alwaysOn: { value: "Needs a server plan; free for a new server's first 24 hours", source: SRC.uzox247 },
    sources: { value: "Spotify, Apple Music, Deezer, Tidal, YouTube", source: SRC.uzoxHome },
    beyondMusic: { value: "A song quiz; text-to-speech with Pro", source: SRC.uzoxHome },
    servers: { value: UZOX_SERVERS, source: SRC.uzoxDirectory },
  },
  fit: `Also four free bots, plus free radio stations and a song quiz, in about ${UZOX_SERVERS} servers.`,
  notes: [
    {
      id: "fourBots",
      text: "Four free bots (uzox and three more), each in its own voice channel. Server plans add 3 to 6 Pro bots.",
      source: SRC.uzoxBots,
    },
    {
      id: "free",
      text: "Free: playing music, the queue (up to 300 tracks), autoplay, radio stations, the song quiz and saved queues.",
      source: SRC.uzoxHome,
    },
    {
      id: "pro",
      text: "Pro starts at USD 3.99 a month. Pro User adds audio filters, a 14-band EQ, lyrics and text-to-speech. Server plans add 24/7 and Pro bots, and lift the 300-track queue limit.",
      source: SRC.uzoxPremium,
    },
    { id: "plans", text: "Its FAQ says plans are managed and cancelled from the web dashboard.", source: SRC.uzoxPremium },
    {
      id: "servers",
      text: `Discord's App Directory lists it in ${UZOX_SERVERS} servers.`,
      source: SRC.uzoxDirectory,
    },
  ],
};

const greenBot: Bot = {
  id: "green-bot",
  name: "Green-bot",
  isBypass: false,
  cells: {
    freeBots: { value: null },
    paidFrom: { value: "USD 2.99/month (Premium); USD 4.99/month per server", source: SRC.greenPremium },
    web: { value: "Web dashboard; web player and Discord Activity on the free plan", source: SRC.greenPremium },
    audio: { value: "Premium lists 320 kbps", source: SRC.greenPremium },
    alwaysOn: { value: "Needs Premium Server or a Custom Bot", source: SRC.greenPremium },
    sources: { value: null },
    beyondMusic: {
      value:
        "Welcome messages, levels, music games in the call, tickets, giveaways, temporary voice rooms, live alerts, role menus, custom commands, logs, quests, server stats and AI images or songs with /imagine",
      source: SRC.greenHome,
    },
    servers: { value: GREEN_SERVERS, source: SRC.greenDirectory },
  },
  fit: "A free web player and Discord Activity for everyone, many server tools in the same bot (levels, tickets, giveaways, live alerts and more), and the lowest paid plan in this table.",
  notes: [
    {
      id: "allInOne",
      text: "It calls itself an all-in-one bot: music plus welcome messages, levels, games, tickets, giveaways, temporary voice rooms, live alerts for YouTube, Twitch, Kick and Reddit, role menus, custom commands, logs and more.",
      source: SRC.greenHome,
    },
    {
      id: "webPlayer",
      text: "The web player and the Discord Activity are the same player, with lyrics that follow the song line by line.",
      source: SRC.greenMusic,
    },
    {
      id: "plans",
      text: "Premium (USD 2.99 a month) adds the Beat AI DJ, audio filters and 320 kbps audio; Premium Server (USD 4.99 a month) adds 24/7 and AI characters for one server; a Custom Bot with your own name and picture is USD 7.50 a month.",
      source: SRC.greenPremium,
    },
    {
      id: "servers",
      text: `Discord's App Directory lists it in ${GREEN_SERVERS} servers.`,
      source: SRC.greenDirectory,
    },
  ],
};

/** Values for the ICU arguments of the translated Bypass copy (landing.compareData.bots.bypass). */
export const COMPARE_VALUES = {
  count: FLEET_FREE_INSTANCES,
  price: FOUNDER_PRICE_USD,
  spots: FOUNDER_SPOTS,
  languages: LANGUAGE_COUNT,
};

/** Table rows, Bypass first. */
export const bots: Bot[] = [bypass, jockie, uzox, greenBot];

/** The honest last word of the /compare intro. */
export const bypassCaveat =
  "Bypass is new and small, about 25 servers in November 2026, so it has the shortest record of the four.";

/** Bots the old home table listed that no longer play music. */
export const retiredBots: RetiredBot[] = [
  {
    id: "fredboat",
    name: "FredBoat",
    status: "Retired in June 2026",
    notes: [
      {
        id: "retired",
        text: "The FredBoat team announced on its official subreddit on 2 June 2026 that FredBoat has been retired.",
        source: SRC.fredboatRetired,
      },
      { id: "site", text: "fredboat.com returned an error (HTTP 522) when we checked.", source: SRC.fredboatSite },
    ],
  },
  {
    id: "hydra",
    name: "Hydra",
    status: "No music since February 2023",
    notes: [
      {
        id: "removed",
        text: "Hydra removed all music features on 7 February 2023, after a letter from YouTube's legal team.",
        source: SRC.hydraArticle,
      },
      {
        id: "premium",
        text: "Its premium plans now cover levels, welcome messages, reaction roles and the message builder.",
        source: SRC.hydraPremium,
      },
    ],
  },
];

/** Where Bypass facts can be checked (not required per cell). */
export const bypassSources: Source[] = [
  { id: "bypassGithub", url: GITHUB_URL, label: "Bypass source code on GitHub (bot instances, audio encoder, pricing constants)" },
  { id: "bypassPatreon", url: PATREON_URL, label: "Bypass on Patreon (Founder tier)" },
];

export interface SourceGroup {
  id: string;
  name: string;
  sources: Source[];
}

function unique(sources: (Source | undefined)[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const source of sources) {
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    out.push(source);
  }
  return out;
}

/** Every URL used on the page, grouped by bot, for the Sources list. */
export const sourceGroups: SourceGroup[] = [
  ...bots.map((bot) => ({
    id: bot.id,
    name: bot.name,
    sources: bot.isBypass
      ? bypassSources
      : unique([...columns.map((c) => bot.cells[c.key].source), ...bot.notes.map((n) => n.source)]),
  })),
  ...retiredBots.map((bot) => ({ id: bot.id, name: bot.name, sources: unique(bot.notes.map((n) => n.source)) })),
];
