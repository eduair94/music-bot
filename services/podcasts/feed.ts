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

/** Longest `<item>` read as an episode; a bigger one is skipped (no episode needs that much). */
const MAX_ITEM_CHARS = 64 * 1024;
/** Most `<item>`s looked at in one feed, episodes or not. */
const MAX_ITEMS_SCANNED = 2000;
/** Longest start tag read for its attributes. */
const MAX_TAG_CHARS = 4096;

/*
 * Feeds come from anywhere and are read on the event loop that plays every
 * server's audio, so they are scanned with indexOf only: every search starts
 * after the previous one and gives up at the first missing closing tag. No
 * regular expression here backtracks over the feed (unanchored lazy patterns
 * such as <item>[\s\S]*?</item> take quadratic time on unclosed tags).
 */

/** A piece of XML and a copy with A-Z lowered (same length, so the indexes match). */
interface Xml {
  raw: string;
  lower: string;
}

function xmlOf(raw: string): Xml {
  return { raw, lower: raw.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()) };
}

function sliceOf(xml: Xml, start: number, end?: number): Xml {
  return { raw: xml.raw.slice(start, end), lower: xml.lower.slice(start, end) };
}

/** Where a start tag `<tag` (then a space, `>` or `/`) is, from `from`; -1 when there is none. */
function startTag(xml: Xml, tag: string, from = 0): number {
  const open = `<${tag}`;
  for (let at = xml.lower.indexOf(open, from); at >= 0; at = xml.lower.indexOf(open, at + 1)) {
    const next = xml.lower.charCodeAt(at + open.length);
    if (next === 0x3e || next === 0x2f || next === 0x20 || next === 0x09 || next === 0x0a || next === 0x0d) return at;
  }
  return -1;
}

/** The content of the first `tag` element ("" when it closes itself), or undefined when there is none or it never closes. */
function element(xml: Xml, tag: string): string | undefined {
  const at = startTag(xml, tag);
  if (at < 0) return undefined;
  const gt = xml.raw.indexOf(">", at);
  if (gt < 0) return undefined;
  if (xml.raw[gt - 1] === "/") return "";
  const close = xml.lower.indexOf(`</${tag}`, gt);
  return close < 0 ? undefined : xml.raw.slice(gt + 1, close);
}

/** `xml` without its `tag` elements (from an unclosed one to the end). */
function without(xml: Xml, tag: string): Xml {
  let raw = "";
  let from = 0;
  for (let at = startTag(xml, tag); at >= 0; at = startTag(xml, tag, from)) {
    raw += xml.raw.slice(from, at);
    const close = xml.lower.indexOf(`</${tag}>`, at);
    if (close < 0) return xmlOf(raw);
    from = close + tag.length + 3;
  }
  return xmlOf(raw + xml.raw.slice(from));
}

/** An attribute of the first `tag` start tag ("" when there is none). */
function attribute(xml: Xml, tag: string, attr: string): string {
  const at = startTag(xml, tag);
  if (at < 0) return "";
  const gt = xml.raw.indexOf(">", at);
  // The start tag only, and never more than a few KB of it: the pattern below then stays cheap.
  const node = xml.raw.slice(at, Math.min(gt < 0 ? xml.raw.length : gt + 1, at + MAX_TAG_CHARS));
  const value = new RegExp(`\\s${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(node);
  return value ? decode(value[2] ?? value[3] ?? "").trim() : "";
}

/** `text` without its tags; a `<` that never closes is kept as text. */
function stripTags(text: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const lt = text.indexOf("<", from);
    const gt = lt < 0 ? -1 : text.indexOf(">", lt);
    if (gt < 0) return out + text.slice(from);
    out += text.slice(from, lt);
    from = gt + 1;
  }
}

/** The text of an element: CDATA as it is, anything else without tags and with its entities decoded. */
function text(raw: string | undefined): string {
  if (raw === undefined) return "";
  const trimmed = raw.trim();
  const cdata = trimmed.startsWith("<![CDATA[") && trimmed.endsWith("]]>");
  return (cdata ? trimmed.slice(9, -3) : decode(stripTags(raw))).replace(/\s+/g, " ").trim();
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
function audioOf(item: Xml): string {
  const url = attribute(item, "enclosure", "url");
  const type = attribute(item, "enclosure", "type").toLowerCase();
  if (!/^https?:\/\/\S+$/i.test(url)) return "";
  if (type.startsWith("audio/")) return url;
  return !type && /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|$)/i.test(url) ? url : "";
}

function episodeOf(item: Xml, showImage: string): Episode | null {
  const audioUrl = audioOf(item);
  if (!audioUrl) return null;
  const date = new Date(text(element(item, "pubdate")));
  const guid = text(element(item, "guid"));
  return {
    key: episodeKey(guid || audioUrl),
    title: text(element(item, "title")) || text(element(item, "itunes:title")) || "Episode",
    audioUrl,
    published: Number.isNaN(date.getTime()) ? null : date,
    durationMs: parseDuration(text(element(item, "itunes:duration"))),
    image: https(attribute(item, "itunes:image", "href")) || showImage
  };
}

/**
 * A feed's show and its playable episodes (at most `maxEpisodes`, newest
 * first). Linear in the feed's size whatever it holds: items bigger than
 * MAX_ITEM_CHARS are skipped, at most MAX_ITEMS_SCANNED are looked at, and the
 * first item that never closes ends the list.
 */
export function parseFeed(source: string, maxEpisodes = 300): Feed {
  const xml = xmlOf(source);
  const firstItem = startTag(xml, "item");
  const channel = firstItem >= 0 ? sliceOf(xml, 0, firstItem) : xml;
  if (startTag(channel, "rss") < 0 && startTag(channel, "channel") < 0 && startTag(channel, "feed") < 0) {
    return { title: "", image: "", episodes: [] };
  }
  // The show's own <title>, not the one inside its <image>.
  const title = text(element(without(channel, "image"), "title"));
  const image = https(attribute(channel, "itunes:image", "href")) || https(text(element(xmlOf(element(channel, "image") ?? ""), "url")));

  const episodes: Episode[] = [];
  let scanned = 0;
  for (let at = firstItem; at >= 0 && scanned < MAX_ITEMS_SCANNED && episodes.length < maxEpisodes; scanned++) {
    const end = xml.lower.indexOf("</item>", at);
    if (end < 0) break;
    const episode = end - at <= MAX_ITEM_CHARS ? episodeOf(sliceOf(xml, at, end), image) : null;
    if (episode) episodes.push(episode);
    at = startTag(xml, "item", end + 7);
  }
  // Feeds list the newest first, but not all of them: sort when every episode has a date.
  if (episodes.every((e) => e.published)) episodes.sort((a, b) => b.published!.getTime() - a.published!.getTime());
  return { title, image, episodes };
}

const words = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Where `wanted` is among `episodes`: its key, else the title that is those
 * words, else the first that holds them; with nothing wanted, the latest (0).
 * -1 when nothing matches.
 */
export function findEpisode(episodes: Episode[], wanted: string | undefined): number {
  if (!episodes.length) return -1;
  if (!wanted) return 0;
  const byKey = episodes.findIndex((e) => e.key === wanted);
  if (byKey >= 0) return byKey;
  const target = words(wanted);
  // "Chapter I" is no search for "Chapter IV", which came out later.
  const exact = episodes.findIndex((e) => words(e.title) === target);
  return exact >= 0 ? exact : episodes.findIndex((e) => words(e.title).includes(target));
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
