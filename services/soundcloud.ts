import axios from "axios";
import { SoundCloudExtractor } from "@discord-player/extractor";
import { type ExtractorInfo, type ExtractorSearchContext, type ExtractorStreamable, type GuildQueueHistory, type Track, Util } from "discord-player";
import type { BridgedSong } from "./linkBridge";

/**
 * SoundCloud, played through the same yt-dlp pipe as YouTube songs.
 *
 * discord-player's extractor hands FFmpeg the address of an HLS playlist.
 * The FFmpeg we ship (ffmpeg-static 4.4, a static build) crashes on any
 * network address inside our Debian image: its name lookup needs the glibc it
 * was built with ("Segmentation fault", exit 139). The player saw a stream
 * that ended at once and reported the song as finished: 87 of the 87
 * SoundCloud songs of 2026-12-10..24 "finished" within 0.4 s, in silence. Audio
 * piped into FFmpeg, as every other source does it, needs no lookup.
 */

const SOUNDCLOUD_HOSTS = new Set(["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"]);
const SHORT_HOST = "on.soundcloud.com";
const TIMEOUT_MS = 8000;

/**
 * SoundCloud's formats without its 30-second previews: a Go+ song offers
 * nothing else, and "no such format" sends it to another upload of the song.
 */
export const SOUNDCLOUD_AUDIO_FORMAT = "bestaudio[format_id!*=preview]";

type StreamFn = (track: Track) => Promise<ExtractorStreamable>;

/** discord-player's SoundCloud extractor (searches, songs, sets) with our own audio. */
export class PipedSoundCloudExtractor extends SoundCloudExtractor {
  // Set by `withStream`: the extractor's options have no place for it.
  protected openStream: StreamFn = () => Promise.reject(new Error("SoundCloud has no stream function"));

  /** The extractor class to register, its songs streamed by `openStream`. */
  public static withStream(openStream: StreamFn): typeof PipedSoundCloudExtractor {
    return class extends PipedSoundCloudExtractor {
      protected openStream = openStream;
    };
  }

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    return withFullLengths(await super.handle(query, context));
  }

  public async getRelatedTracks(track: Track, history: GuildQueueHistory): Promise<ExtractorInfo> {
    return withFullLengths(await super.getRelatedTracks(track, history));
  }

  /** The library types this as an address (all its own one returns); the player takes a stream just as well. */
  public async stream(track: Track): Promise<string> {
    return (await this.openStream(track)) as string;
  }
}

/**
 * A song SoundCloud only previews says it lasts the preview's 30 s; its own
 * length is what another upload of it is found by, and what the server's
 * length limit is about.
 */
function withFullLengths(info: ExtractorInfo): ExtractorInfo {
  for (const track of info.tracks) {
    const full = (track.metadata as { full_duration?: unknown } | null)?.full_duration;
    if (typeof full === "number" && full > track.durationMS) track.duration = Util.buildTimeCode(Util.parseMS(full));
  }
  return info;
}

function hostOf(text: string): string | null {
  try {
    return new URL(text).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Whether `text` links to soundcloud.com (any page of it, share links included). */
export function isSoundCloudUrl(text: string): boolean {
  const host = hostOf(text);
  return host !== null && (SOUNDCLOUD_HOSTS.has(host) || host === SHORT_HOST);
}

/**
 * A SoundCloud link as the player's extractor reads it: the plain host (it
 * does not know m. and www.) and no share parameters. The app's share links
 * (on.soundcloud.com/…) are followed to the song, and a search page becomes
 * the words searched for. Any other text unchanged.
 */
export async function plainSoundCloudLink(text: string): Promise<string> {
  if (!isSoundCloudUrl(text)) return text;
  let url = new URL(text);
  if (url.hostname.toLowerCase() === SHORT_HOST) {
    try {
      const res = await axios.get(url.toString(), { timeout: TIMEOUT_MS, maxRedirects: 5, validateStatus: () => true });
      url = new URL((res.request?.res?.responseUrl as string | undefined) ?? text);
    } catch (error) {
      console.warn(`[SoundCloud] Share link not followed: ${(error as Error)?.message ?? error}`);
      return text;
    }
    if (!SOUNDCLOUD_HOSTS.has(url.hostname.toLowerCase())) return text;
  }
  const words = /^\/search(?:\/|$)/.test(url.pathname) && url.searchParams.get("q")?.trim();
  return words || `https://soundcloud.com${url.pathname.replace(/\/+$/, "")}`;
}

/** Second path segments that are lists of an account, not songs. */
const ACCOUNT_PAGES = new Set(["sets", "likes", "tracks", "albums", "reposts", "popular-tracks", "followers", "following", "comments"]);

/** soundcloud.com/<account>/<song> (a private song adds its secret), not an account, a set or another list. */
export function isSoundCloudSong(text: string): boolean {
  if (!isSoundCloudUrl(text) || hostOf(text) === SHORT_HOST) return false;
  const path = new URL(text).pathname.split("/").filter(Boolean);
  return path.length >= 2 && !ACCOUNT_PAGES.has(path[1]);
}

/** oEmbed's answer → the song: its title is "<song> by <account>". */
export function songFromOEmbed(data: unknown): BridgedSong | null {
  const { title, author_name: author, thumbnail_url: cover } = (data ?? {}) as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim()) return null;
  const artist = typeof author === "string" ? author.trim() : "";
  const suffix = ` by ${artist}`;
  const song = artist && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  return { title: song.trim(), artist, durationSec: null, thumbnail: typeof cover === "string" ? cover : null };
}

/**
 * What a SoundCloud song link is called, from SoundCloud's public oEmbed, for
 * when the extractor cannot read the link: the song is then matched on YouTube
 * like a Spotify one. Null when it is no song link or SoundCloud has no such song.
 */
export async function soundCloudSong(text: string): Promise<BridgedSong | null> {
  if (!isSoundCloudSong(text)) return null;
  try {
    const { data } = await axios.get("https://soundcloud.com/oembed", { params: { format: "json", url: text }, timeout: TIMEOUT_MS });
    return songFromOEmbed(data);
  } catch (error) {
    console.warn(`[SoundCloud] No description for ${text}: ${(error as Error)?.message ?? error}`);
    return null;
  }
}
