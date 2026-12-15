import { createHash } from "crypto";
import { formatDuration, truncate } from "../../utils/format";

/**
 * Podcast RSS feeds, read without an XML library: a feed is a list of
 * `<item>`s, and the few fields the bot needs (title, audio enclosure, date,
 * length, art) are simple elements and attributes. Only complete items are
 * read, so a feed cut at the download cap still gives its first episodes
 * (feeds list the newest first). Pure: no network.
 */

export interface Episode {
  /** Stable short id (from the guid, else the audio address): the autocomplete value. */
  key: string;
  title: string;
  audioUrl: string;
  published: Date | null;
  /** 0 when the feed does not say. */
  durationMs: number;
  /** https art for the panel ("" when none). */
  image: string;
}

export interface Feed {
  title: string;
  /** The show's https art ("" when none). */
  image: string;
  /** Newest first. */
  episodes: Episode[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The text of an element: CDATA as it is, anything else with its entities decoded. */
function text(raw: string | undefined): string {
  if (raw === undefined) return "";
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
  return (cdata ? cdata[1] : decode(raw.replace(/<[^>]+>/g, ""))).replace(/\s+/g, " ").trim();
}

function element(xml: string, tag: string): string | undefined {
  const name = tag.replace(":", "\\:");
  return new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1];
}

function attribute(xml: string, tag: string, attr: string): string {
  const name = tag.replace(":", "\\:");
  const node = new RegExp(`<${name}\\s[^>]*>`, "i").exec(xml)?.[0];
  const value = node && new RegExp(`\\s${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(node);
  return value ? decode(value[2] ?? value[3] ?? "").trim() : "";
}

const https = (url: string): string => (/^https:\/\/\S+$/i.test(url) ? url : "");

/** itunes:duration ("4:01:20", "12:05", "3725") in milliseconds; 0 when unreadable. */
export function parseDuration(value: string | undefined): number {
  const raw = (value ?? "").trim();
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.floor(Number(raw)) * 1000;
  if (!/^\d+(:\d{1,2}){1,2}$/.test(raw)) return 0;
  return raw.split(":").reduce((total, part) => total * 60 + Number(part), 0) * 1000;
}

export function episodeKey(identity: string): string {
  return createHash("sha1").update(identity).digest("hex").slice(0, 12);
}

/** An episode's key (what the /podcast autocomplete gives), not words to find in titles. */
export function isEpisodeKey(value: string | null | undefined): boolean {
  return /^[0-9a-f]{12}$/.test((value ?? "").trim());
}

/** The audio of an item: an audio enclosure, or one with no type whose address names an audio file. */
function audioOf(item: string): string {
  const url = attribute(item, "enclosure", "url");
  const type = attribute(item, "enclosure", "type").toLowerCase();
  if (!/^https?:\/\//i.test(url)) return "";
  if (type.startsWith("audio/")) return url;
  return !type && /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|$)/i.test(url) ? url : "";
}

/** A feed's show and its playable episodes (at most `maxEpisodes`, newest first). */
export function parseFeed(xml: string, maxEpisodes = 300): Feed {
  const firstItem = xml.search(/<item[\s>]/i);
  const channel = firstItem >= 0 ? xml.slice(0, firstItem) : xml;
  if (!/<(rss|channel|feed)[\s>]/i.test(channel)) return { title: "", image: "", episodes: [] };
  // The show's own <title>, not the one inside its <image>.
  const title = text(element(channel.replace(/<image[\s>][\s\S]*?<\/image>/gi, ""), "title"));
  const image = https(attribute(channel, "itunes:image", "href")) || https(text(element(element(channel, "image") ?? "", "url")));

  const episodes: Episode[] = [];
  for (const [item] of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const audioUrl = audioOf(item);
    if (!audioUrl) continue;
    const date = new Date(text(element(item, "pubDate")));
    const guid = text(element(item, "guid"));
    episodes.push({
      key: episodeKey(guid || audioUrl),
      title: text(element(item, "title")) || text(element(item, "itunes:title")) || "Episode",
      audioUrl,
      published: Number.isNaN(date.getTime()) ? null : date,
      durationMs: parseDuration(text(element(item, "itunes:duration"))),
      image: https(attribute(item, "itunes:image", "href")) || image
    });
    if (episodes.length >= maxEpisodes) break;
  }
  // Feeds list the newest first, but not all of them: sort when every episode has a date.
  if (episodes.every((e) => e.published)) episodes.sort((a, b) => b.published!.getTime() - a.published!.getTime());
  return { title, image, episodes };
}

const words = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Where `wanted` is among `episodes`: its key, else the first title holding
 * those words; with nothing wanted, the latest (0). -1 when nothing matches.
 */
export function findEpisode(episodes: Episode[], wanted: string | undefined): number {
  if (!episodes.length) return -1;
  if (!wanted) return 0;
  const byKey = episodes.findIndex((e) => e.key === wanted);
  if (byKey >= 0) return byKey;
  const target = words(wanted);
  return episodes.findIndex((e) => words(e.title).includes(target));
}

/** The episodes whose title holds `typed` (all of them for nothing typed), newest first, at most `limit`. */
export function episodesMatching(episodes: Episode[], typed: string, limit: number): Episode[] {
  const target = words(typed);
  return (target ? episodes.filter((e) => words(e.title).includes(target)) : episodes).slice(0, limit);
}

/**
 * The `count` episodes to queue after `episodes[index]` (newest first list):
 * the ones that came out after it, in release order, so a series goes on;
 * after the latest, the ones before it, newest first, to catch up.
 */
export function followingEpisodes(episodes: Episode[], index: number, count: number): Episode[] {
  if (count <= 0 || index < 0) return [];
  if (index === 0) return episodes.slice(1, 1 + count);
  return episodes.slice(Math.max(0, index - count), index).reverse();
}

/** How an episode reads in an autocomplete list: title, then date and length (100 characters). */
export function episodeChoiceName(episode: Episode): string {
  const date = episode.published ? episode.published.toISOString().slice(0, 10) : "";
  const details = [date, episode.durationMs ? formatDuration(episode.durationMs) : ""].filter(Boolean).join(" · ");
  const tail = details ? ` · ${details}` : "";
  return `🎙️ ${truncate(episode.title, Math.max(20, 100 - 4 - tail.length))}${tail}`.slice(0, 100);
}
