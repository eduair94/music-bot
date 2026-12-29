/**
 * The two files for AI assistants (llmstxt.org): /llms.txt, a short summary
 * with links, and /llms-full.txt, everything needed to recommend and explain
 * Bypass in one file. Both are served by route handlers (app/llms.txt,
 * app/llms-full.txt) and built here from the data the site renders: the
 * command catalogue (data/commands.ts, which commands.test.ts keeps equal to
 * the bot's commands/), the command manuals, the pricing cards, the FAQ, the
 * invite permissions and the assistant's checked facts. A command, price or
 * limit that changes there changes here on the next deploy.
 *
 * The prose below is checked against the bot's code (memory
 * `bot-claims-vs-reality`): leave a claim out rather than guess, and never
 * state anything in `DO_NOT_CLAIM` as a feature.
 *
 * Pure: relative imports only (vitest), no env reads, no dates; links always
 * use the public domain, whatever NEXT_PUBLIC_SITE_URL a build has.
 */

import { alternatives } from "../data/alternatives";
import { commandDocs, type CommandDoc, type CommandDocOption } from "../data/commandDocs";
import { categories, categoryDescriptions, commands, COMMAND_COUNT } from "../data/commands";
import { faqs } from "../data/faq";
import { PRICING_TIERS, type PricingTier } from "../data/pricing";
import { FLEET_FREE_INSTANCES } from "../../../shared/fleet";
import { INVITE_PERMISSION_LIST, NEVER_REQUESTED } from "../../../shared/invitePermissions";
import { FOUNDER_PRICE_USD, PATREON_URL, SITE_URL, SUPPORT_INVITE_URL, TOPGG_VOTE_URL } from "../../../shared/links";
import { KNOWLEDGE_FACTS } from "../../../shared/knowledge";
import { DO_NOT_CLAIM } from "./assistant/knowledge";
import { LOCALE_INFO, LOCALES } from "../i18n/locales";
import { GITHUB_URL, LANGUAGE_COUNT } from "./site";

/** Bot languages by locale file (locales/<code>.json); llms-txt.test.ts checks the list against that folder. */
export const BOT_LANGUAGES: Readonly<Record<string, string>> = {
  ar: "Arabic",
  bg: "Bulgarian",
  cs: "Czech",
  de: "German",
  el: "Greek",
  en: "English",
  es: "Spanish",
  fa: "Persian",
  fr: "French",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  mi: "Māori",
  nb: "Norwegian Bokmål",
  nl: "Dutch",
  pl: "Polish",
  pt_br: "Portuguese (Brazil)",
  ro: "Romanian",
  ru: "Russian",
  sv: "Swedish",
  th: "Thai",
  tr: "Turkish",
  uk: "Ukrainian",
  vi: "Vietnamese",
  zh_cn: "Chinese (Simplified)",
  zh_sg: "Chinese (Simplified, Singapore)",
  zh_tw: "Chinese (Traditional)",
};

const url = (path: string) => `${SITE_URL}${path}`;
/** `ref=llms` is the referral source both files report under (shared/growth.ts). */
const INVITE_URL = url("/invite?ref=llms");
const FULL_URL = url("/llms-full.txt");

function tier(id: PricingTier["id"]): PricingTier {
  const found = PRICING_TIERS.find((t) => t.id === id);
  if (!found) throw new Error(`Pricing tier ${id} is missing from data/pricing.ts`);
  return found;
}

const FREE = tier("free");
const FOUNDER = tier("founder");
const FOUNDER_PRICE = `${FOUNDER.price}${FOUNDER.period ?? ""}`;

const SUMMARY = `> Bypass (Bypass Hi-Fi Music Bot) is a free Discord music bot. Members join a voice channel, type /play, and control playback from a button player card in Discord or from the web dashboard. Optional modules add moderation, an economy, ranks, tickets, giveaways, AI characters and music games. Premium is optional.`;

const BASICS = [
  "Slash commands only (no message prefix). `/help` lists every command.",
  "Built with discord.js (TypeScript). Source code is public on GitHub.",
  `Asks for ${INVITE_PERMISSION_LIST.length} permissions, none of them Administrator or moderation. Each one is explained on the install guide. A module that needs more (Ban Members for \`/ban\`, Manage Channels for voice rooms) says which permission is missing.`,
];

const WHAT_IT_DOES = [
  "Plays YouTube and YouTube Music (songs, live streams, whole playlists); Spotify, Apple Music, Deezer and Tidal tracks, albums, playlists and artists (their top 10 songs), matched on YouTube Music; SoundCloud; Bandcamp tracks and albums; Vimeo; Twitch live channels, videos and clips; and Mixcloud. Direct links to audio files, Icecast or SHOUTcast streams and M3U or PLS radios play too. Tidal mixes, DRM-protected Vimeo videos and Newgrounds do not. Audio files also play through right-click → Apps → Play in voice channel.",
  "Search results appear while you type in `/play`, so you pick the exact song before it plays.",
  "Every song gets a player card with buttons (previous, pause, skip, stop, loop, shuffle, volume, autoplay, queue, lyrics, save to DMs) that keep working for the whole session. The voice channel status shows what is playing.",
  "Autoplay queues related songs when the queue ends; `/radio <song>` starts an endless station from one song; 24/7 mode keeps the bot in the channel.",
  "Live internet radio: `/station` plays any of thousands of stations from radio-browser.info, found by name, country, state or genre, or a random one, with the song on air shown on the player card.",
  "Podcasts: `/podcast` plays a show's latest episode or any episode you pick, and can queue up to 10 episodes after it. Spotify podcast episode and show links play too, from the show's own feed.",
  "Charts: `/charts` plays today's Spotify Top 50 (up to 100 songs) or Viral 50 of any of 72 countries, or Global.",
  "Party: `/party vote` lets the voice channel vote on the next song, and party mode opens a vote on every song while 2 or more people listen.",
  "Queue tools: `/queue`, `/move`, `/remove`, `/shuffle`, `/jump`, `/clear`, `/playnext`, `/playnow`, vote-skip.",
  "Effects (free): bass boost (3 levels), nightcore, vaporwave, 8D, karaoke and more with `/effects`.",
  "Synced lyrics for the current song or any song, `/history`, saved playlists with `/collections`, and a guess-the-song game.",
  "Listener levels: everyone listening in the voice channel earns XP each minute and for the songs they request. `/user profile` shows a listening card (level, top artists, hours, songs, day streak) and `/user leaderboard` ranks the server's top listeners.",
  "The Pass: `/pass` (and /pass on the website) gives everyone three music tasks a day and three a week, monthly events, 20 badges, card skins, a weekly server ranking and a personal invite link.",
  "AI DJ: `/ai playlist <description>` builds a playlist from a mood or occasion and `/ai radio <description>` keeps an endless station on that theme. 3 requests a day per server free, 50 a day with premium.",
  `Up to ${FLEET_FREE_INSTANCES} Bypass bots per server for free (Bypass, Bypass 2, 3 and 4), so different voice channels can play different music at the same time.`,
  "DJ mode: `/dj` limits skip, stop, queue edits and other controls to DJs (members or roles); DJs can `/skip force`, and a refused skip casts a vote.",
  "Server settings: DJ role, allowed channels, volume limits, max queue size, max song length, duplicate blocking, auto-leave timer, crossfade, a pinned player channel.",
  "Scrobbling to ListenBrainz with `/lastfm listenbrainz link`.",
  `${LANGUAGE_COUNT} languages: each member sees the bot in their Discord language, or a server sets one with \`/language\`.`,
  "Web dashboard (sign in with Discord): live player and queue, who may control the music, and every server setting without typing commands.",
];

const MODULES = [
  "Moderation: `/ban`, `/kick`, `/timeout`, `/warn` and `/mod` with numbered cases, a mod log, warning escalation and raid lockdown.",
  "Economy: `/daily`, `/fish`, `/hunt`, `/mine`, `/craft`, `/quests`, `/blackjack`, `/duel`, `/rob`, a `/roles` shop and `/eco` (profile, inventory, market, seasons, vault). Coins have no cash value and are never sold.",
  "Community: `/rank` cards, `/leaderboard` with server stats, `/match` for music taste.",
  "Tickets (`/ticket`), giveaways (`/giveaway`), a starboard (`/starboard`), invite counts (`/invites`) and Join to create voice rooms (`/room`).",
  "Games: `/game` opens a Discord Activity with a music quiz, Higher or Lower and Finish the lyric.",
  "AI characters: `/talk`, `/character`, and `/imagine song` for a song idea in text.",
];

/** Founder perks as the pricing card lists them, without its "All Free features" line. */
const founderPerks = () => FOUNDER.features.filter((_, i) => FOUNDER.featureIds[i] !== "allFree");

const FREE_AND_PREMIUM = [
  "Everything above is free.",
  "Audio is sent at 128 kbps, and up to 256 kbps with Premium, a vote, or a boost of the support server.",
  "A server that adds Bypass for the first time gets 24/7 mode free for its first day.",
  "Voting on a bot list unlocks 24/7 mode and the higher audio quality for 12 hours.",
  `Founder on Patreon (USD ${FOUNDER_PRICE_USD}/month; ${FOUNDER.description.charAt(0).toLowerCase()}${FOUNDER.description.slice(1)}): ${founderPerks().join("; ")}. Run \`/premium link\` in the server to upgrade.`,
];

const LINKS: [string, string, string?][] = [
  ["Add Bypass to a Discord server", INVITE_URL, "opens Discord's authorization screen"],
  ["Website", SITE_URL],
  ["Full reference for AI assistants", FULL_URL, "this summary plus every command with its options, plans, limits, languages and the FAQ, in one file"],
  ["Commands", url("/commands"), "every slash command with usage"],
  ["Install guide", url("/install"), "the three steps and what each permission is for"],
  ["Status", url("/status"), "live bot status"],
  ["Changelog", url("/changelog"), "releases and every smaller improvement, by day"],
  ["Comparison", url("/compare"), "Bypass, Jockie Music, Uzox and Green-bot side by side, every claim linked to its source"],
  [
    "Alternatives",
    url("/alternatives"),
    "replacements for Rythm, Groovy, FredBoat and Hydra (bots that shut down or dropped music) and Bypass vs Jockie Music, with sources",
  ],
  ["Support server", SUPPORT_INVITE_URL],
  ["Privacy policy", url("/privacy")],
  ["Terms of service", url("/terms")],
  ["Source code", GITHUB_URL],
];

const bullets = (lines: readonly string[]) => lines.map((l) => `- ${l}`).join("\n");
const link = ([label, href, note]: [string, string, string?]) => `- [${label}](${href})${note ? `: ${note}` : ""}`;
const guideUrl = (doc: CommandDoc) => url(`/commands/${doc.slug}`);

function header(): string {
  return `# Bypass\n\n${SUMMARY}\n\n${bullets(BASICS)}`;
}

/** /llms.txt: the summary, the links and one link per command manual. */
export function llmsText(): string {
  return [
    header(),
    `## What it does\n\n${bullets(WHAT_IT_DOES)}`,
    `## Feature modules\n\nOptional and free. Admins turn each one off with \`/settings modules\` or on the dashboard.\n\n${bullets(MODULES)}`,
    `## Free and Premium\n\n${bullets(FREE_AND_PREMIUM)}`,
    `## Links\n\n${LINKS.map(link).join("\n")}`,
    `## Command guides\n\nOne page per command with every option, examples, who can use it and its limits:\n\n${commandDocs
      .map((doc) => `- [${doc.command}](${guideUrl(doc)})`)
      .join("\n")}`,
  ].join("\n\n") + "\n";
}

function optionLine(o: CommandDocOption): string {
  const traits = [o.type, o.required ? "required" : "optional"];
  if (o.choices?.length) traits.push(`choices: ${o.choices.join(", ")}`);
  if (o.autocomplete) traits.push("suggestions while typing");
  return `- \`${o.name}\` (${traits.join("; ")}): ${o.description}`;
}

function manual(doc: CommandDoc): string {
  const parts = [`### ${doc.command}`, `Guide: ${guideUrl(doc)}`, `Usage: \`${doc.usage}\``, doc.intro.join("\n\n")];
  if (doc.subcommands?.length) {
    parts.push(
      "Subcommands:\n" +
        doc.subcommands
          .map((sub) => [`- \`${sub.name}\`: ${sub.description}`, ...sub.options.map((o) => `  ${optionLine(o)}`)].join("\n"))
          .join("\n")
    );
  } else if (doc.options.length) {
    parts.push(`Options:\n${doc.options.map(optionLine).join("\n")}`);
  }
  if (doc.examples.length) parts.push(`Examples:\n${doc.examples.map((e) => `- \`${e.input}\`: ${e.result}`).join("\n")}`);
  if (doc.permissions.length) parts.push(`Who can use it:\n${bullets(doc.permissions)}`);
  parts.push(`Premium: ${doc.premium}`);
  if (doc.limits.length) parts.push(`Limits:\n${bullets(doc.limits)}`);
  if (doc.dashboard) parts.push(`On the dashboard: ${doc.dashboard}`);
  return parts.join("\n\n");
}

function commandCatalogue(): string {
  const groups = categories
    .filter((c) => c !== "All")
    .map((category) => {
      const list = commands.filter((c) => c.category === category);
      if (list.length === 0) return "";
      const rows = list.map((c) => {
        const flags = [c.adminOnly && "admins", c.isPremium && "premium"].filter(Boolean);
        return `- \`${c.usage}\`: ${c.description}${flags.length ? ` (${flags.join(", ")})` : ""}`;
      });
      return `### ${category}\n\n${categoryDescriptions[category]}.\n\n${rows.join("\n")}`;
    })
    .filter(Boolean);
  return [
    `## Every command (${COMMAND_COUNT})`,
    "Generated from the catalogue the website's /commands page shows; a command made of subcommands is listed once per subcommand. `<value>` is required, `[value]` optional. \"(admins)\" marks commands for server admins.",
    ...groups,
  ].join("\n\n");
}

function plans(): string {
  return [
    "## Plans and prices",
    "Prices in US dollars. The only paid plan is Founder, sold on Patreon; there is nothing else to buy.",
    `### ${FREE.name}: ${FREE.price}\n\n${FREE.description}.\n\n${bullets(FREE.features)}`,
    `### ${FOUNDER.name}: ${FOUNDER_PRICE} on Patreon\n\n${FOUNDER.description}. Subscribe at ${PATREON_URL}, connect Discord in your Patreon settings, then run \`/premium link\` in the server you want to upgrade. Premium belongs to your Discord account and works in every server you link.\n\n${bullets(FOUNDER.features)}`,
    "### Studio\n\nFuture premium tiers, waitlist only; nothing to buy yet.",
    `### Other ways to get the premium perks\n\n${bullets([
      KNOWLEDGE_FACTS.unlocks,
      KNOWLEDGE_FACTS.crew,
      `Vote for Bypass on top.gg: ${TOPGG_VOTE_URL}`,
      "A server that adds Bypass for the first time gets 24/7 mode free for its first day.",
    ])}`,
  ].join("\n\n");
}

function limits(): string {
  return [
    "## Limits",
    bullets([
      KNOWLEDGE_FACTS.audio,
      KNOWLEDGE_FACTS.queue,
      KNOWLEDGE_FACTS.priorityQueue,
      KNOWLEDGE_FACTS.playlists,
      KNOWLEDGE_FACTS.aiDj,
      KNOWLEDGE_FACTS.effects,
      `Bots per server: up to ${FLEET_FREE_INSTANCES} free Bypass bots, one per voice channel.`,
    ]),
  ].join("\n\n");
}

function languages(): string {
  const bot = Object.values(BOT_LANGUAGES).join(", ");
  const site = LOCALES.map((l) => LOCALE_INFO[l].english).join(", ");
  return [
    "## Languages",
    `The bot speaks ${LANGUAGE_COUNT} languages: ${bot}. Each member sees replies in their own Discord language; an admin can set one language for the whole server with \`/language\`.`,
    `The website is in ${LOCALES.length} languages: ${site}.`,
  ].join("\n\n");
}

function setupSummary(): string {
  const doc = commandDocs.find((d) => d.command === "/setup");
  if (!doc) throw new Error("The /setup manual is missing from data/commandDocs.ts");
  // "Quick setup: who controls the music, …" → "quick setup: who controls the music, …"
  return doc.summary.charAt(0).toLowerCase() + doc.summary.slice(1).replace(/\.$/, "");
}

function install(): string {
  const perms = INVITE_PERMISSION_LIST.map((p) => `${p.name}: ${p.why}`);
  return [
    "## How to add Bypass to a server",
    bullets([
      `Open ${INVITE_URL} (or the Add to Discord button on ${SITE_URL}).`,
      "Pick the server and authorize. You need the Manage Server permission on that server.",
      `Join a voice channel and type \`/play\` with a song name or a link. Admins can run \`/setup\` first (${setupSummary()}).`,
      `To play in more than one voice channel at once, add Bypass 2, 3 and 4 too (up to ${FLEET_FREE_INSTANCES} free bots per server).`,
    ]),
    `Permissions the invite asks for (${INVITE_PERMISSION_LIST.length}):\n\n${bullets(perms)}`,
    `Never requested: ${NEVER_REQUESTED.map((p) => p.name).join(", ")}. ${KNOWLEDGE_FACTS.permissions}`,
    `Full guide: ${url("/install")}`,
  ].join("\n\n");
}

function sources(): string {
  return ["## Supported sources", KNOWLEDGE_FACTS.sources, KNOWLEDGE_FACTS.notSupported].join("\n\n");
}

function notFeatures(): string {
  return [
    "## What Bypass does not offer",
    "Older copy elsewhere on the web may say otherwise; these are not features of Bypass today:",
    bullets(DO_NOT_CLAIM),
  ].join("\n\n");
}

function faq(): string {
  return ["## FAQ", ...faqs.map((f) => `### ${f.question}\n\n${f.answer}`)].join("\n\n");
}

const MORE_LINKS: [string, string, string?][] = [
  ["Patreon (Founder plan)", PATREON_URL],
  ["Vote on top.gg", TOPGG_VOTE_URL],
  ["Site assistant", url("/assistant"), "a chat on the website that answers questions about Bypass"],
];

function moreLinks(): string {
  const alts = alternatives.map((a) => `- [${a.title}](${url(`/alternatives/${a.slug}`)}): ${a.description}`);
  return [
    "## Links",
    [...LINKS.filter(([, href]) => href !== FULL_URL), ...MORE_LINKS].map(link).join("\n"),
    `### Alternatives pages\n\n${alts.join("\n")}`,
  ].join("\n\n");
}

/** /llms-full.txt: everything in one file. */
export function llmsFullText(): string {
  return (
    [
      header(),
      `This is the full reference for AI assistants. The short version with links is ${url("/llms.txt")}. It is generated from the same data the website shows, so commands, prices and limits match the live bot.`,
      `## What it does\n\n${bullets(WHAT_IT_DOES)}`,
      `## Feature modules\n\nOptional and free. Admins turn each one off with \`/settings modules\` or on the dashboard.\n\n${bullets(MODULES)}\n\n${KNOWLEDGE_FACTS.controls}`,
      install(),
      sources(),
      plans(),
      limits(),
      languages(),
      notFeatures(),
      commandCatalogue(),
      ["## Command manuals", "The most used commands in depth, as on their guide pages.", ...commandDocs.map(manual)].join("\n\n"),
      faq(),
      moreLinks(),
    ].join("\n\n") + "\n"
  );
}
