/**
 * What the site assistant knows without a tool call (spec §6.1), built from
 * the same data the site renders so it cannot drift: the FAQ, the pricing
 * cards, the command catalogue, Bypass's own comparison cells and the sourced
 * competitor cells.
 *
 * Facts stated here are the checked ones (memory `real-opus-bitrate`,
 * `docs/ai-dj.md`); claims the bot does not back are in `DO_NOT_CLAIM` and
 * must never appear in the knowledge itself.
 *
 * Pure: no `server-only`, no `@/` imports, no env reads, no dates.
 */

import { commandPageSlugs } from "../../data/commandDocs";
import { commands } from "../../data/commands";
import { bots, columns } from "../../data/comparison";
import { faqs } from "../../data/faq";
import { PRICING_TIERS, type PricingTier } from "../../data/pricing";
import { FOUNDER_MAX_COLLECTIONS, MAX_COLLECTION_TRACKS, MAX_COLLECTIONS_PER_USER } from "../../../../shared/collectionLimits";
import {
  DEFAULT_MAX_QUEUE_SIZE,
  FOUNDER_MAX_QUEUE_SIZE,
  MAX_QUEUE_SIZE_SETTING,
  PRIORITY_SONGS_WAITING,
} from "../../../../shared/queueLimits";

const count = (n: number) => n.toLocaleString("en-US");

/** Old copy has said these; the bot does not do them. */
export const DO_NOT_CLAIM: readonly string[] = [
  "unlimited playlists",
  "per-user /user settings",
  "320 kbps audio",
  "exclusive commands",
  "early access to new features",
];

function tier(name: string): PricingTier {
  const found = PRICING_TIERS.find((t) => t.name === name);
  if (!found) throw new Error(`Pricing tier ${name} is missing from data/pricing.ts`);
  return found;
}

function faqSection(): string {
  return ["FAQ (as shown on the home page, /):", ...faqs.map((f) => `Q: ${f.question}\nA: ${f.answer}`)].join("\n");
}

function plansSection(): string {
  const free = tier("Free");
  const founder = tier("Founder");
  return [
    "Plans:",
    `Free: ${free.price}. ${free.description}. Includes: ${free.features.join("; ")}.`,
    `Founder (the only paid plan, on Patreon): ${founder.price}${founder.period ?? ""}. ${founder.description}. Includes: ${founder.features.join("; ")}.`,
    "Studio: future tiers, waitlist only; nothing to buy yet.",
  ].join("\n");
}

/**
 * Checked facts, one line each, by topic. The assistant reads them all;
 * /llms-full.txt (lib/llms-full.ts) places each under its own heading.
 */
export const KNOWLEDGE_FACTS = {
  audio: "Audio quality: free servers stream at 128 kbps; premium, a recent vote or a support-server boost raise it to up to 256 kbps.",
  effects: "Audio filters (/effects) are free for everyone.",
  aiDj: "AI DJ (/ai): 3 uses a day per server free, 50 a day with premium.",
  unlocks: "Premium can also be unlocked by boosting the Bypass support server; a vote for Bypass gives 24/7 and up to 256 kbps for 12 hours.",
  queue: `Queue: up to ${count(DEFAULT_MAX_QUEUE_SIZE)} songs per server by default (admins can set 1-${count(MAX_QUEUE_SIZE_SETTING)} with /settings queue); Founders can fill it to ${count(FOUNDER_MAX_QUEUE_SIZE)} songs on servers whose limit is ${count(DEFAULT_MAX_QUEUE_SIZE)} or more.`,
  priorityQueue: `Up to ${PRIORITY_SONGS_WAITING} of a Founder's songs at a time play before other listeners' waiting songs (priority queue); the rest of a long playlist goes in at the end.`,
  playlists: `Saved playlists: ${MAX_COLLECTIONS_PER_USER} per person or server free, up to ${FOUNDER_MAX_COLLECTIONS} for Founders, ${count(MAX_COLLECTION_TRACKS)} songs each.`,
  // Sources: services/sites, services/tidal.ts, services/linkBridge.ts, services/webAudio.
  sources: "Sources: /play takes song names and links from YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp (tracks and albums), Vimeo, Twitch (live channels, videos and clips) and Mixcloud. Spotify, Apple Music, Deezer and Tidal songs play the matching track from YouTube Music; their artist links queue the artist's top 10 songs. /station plays internet radio by name, country, state or genre, or a random station; /podcast plays podcast episodes. Direct links to audio files (mp3, flac, wav, ogg, opus, m4a, aac), Icecast or SHOUTcast streams and M3U or PLS radios play too.",
  notSupported: "Not supported: Newgrounds links (the site blocks it), Tidal mixes, DRM-protected Vimeo videos. Last.fm scrobbling is not available; ListenBrainz scrobbling is (/lastfm listenbrainz link with the user token from listenbrainz.org).",
  controls: "Music controls: /dj turns on DJ-only mode and gives or takes DJ from members and roles; /skip force skips at once for DJs and admins; a /skip or ⏭ that the server's rules refuse casts a skip vote instead; /settings crossfade fades each song in and out (0-12 seconds); /settings player pins the player card to one channel. Crossfade and the pinned player are also in the dashboard's Settings.",
  // Feature modules: modules/registry.ts, one switch each (GuildSettings.disabledModules).
  modules: "Feature modules (optional and free; admins turn each one off with /settings modules or in the dashboard's Settings): community (/rank, /leaderboard with server stats, /match); economy (/daily, /fish, /hunt, /mine, /craft, /quests, /blackjack, /duel, /rob, the /roles shop, /eco for profile, inventory, shop, market, seasons and vault; coins have no cash value and are never sold); games (/game opens a Discord Activity with a music quiz, Higher or Lower and Finish the lyric); moderation (/ban, /kick, /timeout, /warn and /mod: numbered cases, mod log, warning escalation, raid lockdown); tickets (/ticket); giveaways (/giveaway); starboard (/starboard); invites (/invites counts invite uses); temporary voice rooms (/room); AI characters (/talk, /character, /imagine song for a song idea in text).",
  permissions: "Permissions: the invite asks only for what music needs, never Administrator or moderation permissions. A module that needs more, such as Ban Members for /ban or Manage Channels for rooms, says which permission is missing.",
} as const;

const FACTS = Object.values(KNOWLEDGE_FACTS).join("\n");

/**
 * Bypass's own cells come from our code and pricing (data/comparison.ts), so
 * they need no source; a competitor's cell is quoted only with the page it
 * came from (ruling R6).
 */
function comparisonSection(): string {
  const own: string[] = [];
  const others: string[] = [];
  for (const bot of bots) {
    for (const column of columns) {
      const cell = bot.cells[column.key];
      if (cell.value === null) continue;
      if (bot.isBypass) own.push(`${bot.name} — ${column.label}: ${cell.value}`);
      else if (cell.source) others.push(`${bot.name} — ${column.label}: ${cell.value} (source: ${cell.source.label})`);
    }
  }
  return [
    "Bypass in the comparison table (from its own code and pricing):",
    ...own,
    "Other bots, as their own pages state (full table on /compare):",
    ...others,
  ].join("\n");
}

const KNOWLEDGE_TEXT = [faqSection(), plansSection(), FACTS, comparisonSection()].join("\n\n");

export function knowledgeText(): string {
  return KNOWLEDGE_TEXT;
}

export interface CommandHit {
  name: string;
  usage: string;
  description: string;
  premium: boolean;
  /** Site-relative manual page, e.g. "/commands/play". */
  page?: string;
}

/** "/ai playlist" has no page of its own; "/ai" does. */
function pageFor(name: string): string | undefined {
  const slug = commandPageSlugs[name] ?? commandPageSlugs[name.split(" ")[0]];
  return slug ? `/commands/${slug}` : undefined;
}

/**
 * Catalogue search: the whole query naming a command exactly (with or without
 * the slash) scores 100, then each word scores 50 if the name contains it,
 * else 20 if the usage does, else 10 if the description does. Ties keep
 * catalogue order. Blank query → [].
 */
export function searchCommands(query: string, limit = 8): CommandHit[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return [];
  const tokens = q.split(" ");

  const scored = commands.map((command, index) => {
    const name = command.name.toLowerCase();
    const usage = command.usage.toLowerCase();
    const description = command.description.toLowerCase();
    let score = name === q || name === `/${q}` ? 100 : 0;
    for (const token of tokens) {
      if (name.includes(token)) score += 50;
      else if (usage.includes(token)) score += 20;
      else if (description.includes(token)) score += 10;
    }
    return { command, index, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(({ command }) => {
      const hit: CommandHit = {
        name: command.name,
        usage: command.usage,
        description: command.description,
        premium: command.isPremium === true,
      };
      const page = pageFor(command.name);
      if (page) hit.page = page;
      return hit;
    });
}
