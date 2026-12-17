import { SITE_LABELS, siteOfHost, type SiteId } from "./sites/sites";
import { isTidalHost } from "./tidal";

/**
 * The music services Bypass reads links of, by host: the one catalogue for
 * naming a link's source (collections, imports) and for telling a service's
 * link from a direct link to audio on any other server.
 *
 *  - YouTube and SoundCloud: their own extractors;
 *  - Spotify, Apple Music, Deezer, Tidal: read and matched on YouTube
 *    (services/linkBridge.ts);
 *  - Bandcamp, Vimeo, Twitch, Mixcloud, Newgrounds: yt-dlp (services/sites).
 *
 * Pure: no player, no network.
 */
export type MusicService = "youtube" | "soundcloud" | "spotify" | "apple" | "deezer" | "tidal" | SiteId;

/** How each service is named to members (brand names, never translated). */
export const MUSIC_SERVICE_NAMES: Record<MusicService, string> = {
  youtube: "YouTube",
  soundcloud: "SoundCloud",
  spotify: "Spotify",
  apple: "Apple Music",
  deezer: "Deezer",
  tidal: "Tidal",
  ...SITE_LABELS
};

const HOSTS: [Exclude<MusicService, SiteId | "tidal">, RegExp][] = [
  ["youtube", /(^|\.)youtube\.com$|^youtu\.be$|(^|\.)youtube-nocookie\.com$/],
  ["soundcloud", /(^|\.)soundcloud\.com$|^snd\.sc$/],
  ["spotify", /^open\.spotify\.com$|^spotify\.link$/],
  ["apple", /^(music|itunes|geo\.music)\.apple\.com$/],
  ["deezer", /(^|\.)deezer\.(com|page\.link)$/]
];

function urlOf(text: string | null | undefined): URL | null {
  try {
    const url = new URL((text ?? "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** The service a web link belongs to (any page of it), or null. */
export function musicServiceOf(text: string | null | undefined): MusicService | null {
  const url = urlOf(text);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const known = HOSTS.find(([, pattern]) => pattern.test(host))?.[0];
  if (known) return known;
  if (isTidalHost(host)) return "tidal";
  return siteOfHost(url.href);
}

/**
 * A web link that is no page of a music service: audio on some server (a
 * file, a radio stream, a playlist file), or a page that is no audio at all.
 * services/webAudio/extractor.ts plays it, and tells which it is when the
 * server answers.
 */
export function isDirectLink(text: string | null | undefined): boolean {
  return urlOf(text) !== null && musicServiceOf(text) === null;
}
