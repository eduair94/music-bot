import type { PlaylistEntry } from "./discordPlayer";

/**
 * YouTube pages that hold songs without being a playlist: a channel (what
 * "Share" on an artist gives) and a YouTube Music album page. YouTube has no
 * `list=` for them, so the player found nothing at the link (prod 12-23: a
 * new server's 14th minute), or searched for the address as if it were words
 * and played whatever came up. yt-dlp lists both.
 */

/** Songs a channel link queues: its newest uploads. */
export const CHANNEL_SONGS = 50;

const CHANNEL_PATH = /^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/([^/]*))?\/?$/;
/** Tabs of a channel that hold videos; any other one (playlists, community, about…) stands for its uploads. */
const VIDEO_TABS = new Set(["videos", "shorts", "streams"]);

export interface YouTubePage {
  /** The addresses yt-dlp lists for this link, best first: the next one when one has nothing. */
  urls: string[];
  /** The channel's page, without a tab; null for an album. */
  channel: string | null;
  /** The link asks for what the channel is streaming now. */
  live: boolean;
}

/** The songs page a (normalised) YouTube link points at; null for a video, a playlist and anything else. */
export function youTubePageOf(text: string): YouTubePage | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!/^(www|music)\.youtube\.com$/.test(url.hostname) || url.searchParams.has("list")) return null;
  if (/^\/browse\/MPREb_[\w-]+$/.test(url.pathname)) {
    return { urls: [`https://music.youtube.com${url.pathname}`], channel: null, live: false };
  }
  const match = CHANNEL_PATH.exec(url.pathname);
  if (!match) return null;
  const channel = `https://www.youtube.com/${match[1]}`;
  const tab = match[2] ?? "";
  // A channel without that tab (shorts only, streams only) still lists what it has on its own page.
  return { urls: [`${channel}/${VIDEO_TABS.has(tab) ? tab : "videos"}`, channel], channel, live: tab === "live" };
}

type YtDlpEntry = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  uploader?: unknown;
  channel?: unknown;
  live_status?: unknown;
  entries?: unknown;
} | null;

/**
 * A yt-dlp listing → its entries. A channel's own page lists its tabs, each
 * with its videos inside; a tab's videos leave out whose they are, which the
 * listing itself says.
 */
export function listingEntries(listing: YtDlpEntry): PlaylistEntry[] {
  const owner = listing?.uploader || listing?.channel;
  const items = Array.isArray(listing?.entries) ? (listing.entries as YtDlpEntry[]) : [];
  return items.flatMap((item): PlaylistEntry[] => {
    if (Array.isArray(item?.entries)) return listingEntries({ ...item, uploader: item.uploader || owner });
    if (!item?.id) return [];
    const uploader = item.uploader || item.channel || owner;
    return [
      {
        id: String(item.id),
        title: item.title ? String(item.title) : "Unknown title",
        duration: typeof item.duration === "number" ? item.duration : null,
        uploader: uploader ? String(uploader) : null,
        ...(item.live_status === "is_live" ? { live: true } : {})
      }
    ];
  });
}

/** "<artist> - Topic", the channels YouTube makes for artists: they list no videos of their own. */
export function topicArtist(title: string): string | null {
  return /^(.+?)\s+-\s+Topic$/.exec(title)?.[1] ?? null;
}
