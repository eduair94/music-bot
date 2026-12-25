/**
 * Fast YouTube search for /play autocomplete and /search (~0.7 s).
 *
 * youtube-sr stopped working ("fetch failed" for every query), which is why
 * /search never returned anything. youtubei.js search still parses today's
 * results page; playlists are expanded with yt-dlp instead (see
 * discordPlayer.listYouTubePlaylist) because its playlist parser broke.
 */
export interface VideoResult {
  id: string;
  title: string;
  author: string;
  durationText: string | null;
  durationSec: number | null;
  url: string;
  isLive: boolean;
}

import { spawn } from "child_process";
import { ytdlpJson, type YouTubeAccess } from "./ytdlpJson";

type Innertube = any;

let client: Promise<Innertube> | null = null;
const cache = new Map<string, { at: number; results: VideoResult[] }>();
const inflight = new Map<string, Promise<VideoResult[]>>();
const CACHE_MS = 15 * 60 * 1000;

/** Shared youtubei.js client (also used for YouTube Music search in songMatch). */
export async function youtubeClient(): Promise<Innertube> {
  if (!client) {
    client = (async () => {
      // youtubei.js is ESM-only; a dynamic import keeps this CommonJS build working.
      const { Innertube } = await (new Function("m", "return import(m)") as (m: string) => Promise<any>)("youtubei.js");
      // generate_session_locally makes YouTube answer 400 from datacenter IPs.
      return Innertube.create({ retrieve_player: false });
    })().catch((error) => {
      client = null;
      throw error;
    });
  }
  return client;
}

/** `task`'s result, or null when it takes longer than `ms`. */
export async function withTimeout<T>(task: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** "3:28" / "1:02:03" in seconds; null when it is no time. */
export function toSeconds(text: string | null | undefined): number | null {
  if (!text) return null;
  const parts = text.split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export async function searchYouTube(query: string, limit = 8): Promise<VideoResult[]> {
  const key = `${limit}:${query.trim().toLowerCase()}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.results;
  const running = inflight.get(key);
  if (running) return running;

  const task = (async () => {
    const yt = await youtubeClient();
    let response: any;
    try {
      response = await yt.search(query, { type: "video" });
    } catch (error) {
      // A rejected session stays rejected: start a fresh one next time.
      client = null;
      throw error;
    }
    const videos: any[] = (response.videos || response.results || []).filter((v: any) => v?.id && v.type === "Video");
    // youtubei.js drops every video when YouTube serves a layout it can't
    // parse ("Type mismatch, got DecoratedAvatarView"); ask yt-dlp instead.
    if (videos.length === 0) {
      const fallback = await searchWithYtDlp(query, limit);
      if (fallback.length) {
        console.warn(`[YouTubeSearch] youtubei.js found nothing, yt-dlp found ${fallback.length} for: ${query}`);
        cache.set(key, { at: Date.now(), results: fallback });
      }
      return fallback;
    }
    const results = videos.slice(0, limit).map((v: any): VideoResult => {
      const durationText: string | null = v.duration?.text ?? null;
      const title = v.title?.text ?? String(v.title ?? "Unknown");
      return {
        id: v.id,
        title,
        author: v.author?.name ?? "Unknown",
        durationText,
        durationSec: v.duration?.seconds ?? toSeconds(durationText),
        url: `https://www.youtube.com/watch?v=${v.id}`,
        isLive: Boolean(v.is_live) || !durationText
      };
    });
    cache.set(key, { at: Date.now(), results });
    if (cache.size > 1000) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    return results;
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

/** YouTube search through yt-dlp (slower, ~2 s, but independent of youtubei.js). */
export function searchWithYtDlp(query: string, limit = 8): Promise<VideoResult[]> {
  return new Promise((resolve) => {
    const args = ["--flat-playlist", "--dump-single-json", "--no-warnings", "--socket-timeout", "15", "--force-ipv4", `ytsearch${Math.max(1, limit)}:${query}`];
    const proc = spawn("yt-dlp", args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => (out += chunk));
    proc.on("error", () => resolve([]));
    proc.on("close", (code) => {
      if (code !== 0) return resolve([]);
      try {
        const entries: any[] = JSON.parse(out).entries ?? [];
        resolve(
          entries
            .filter((e) => e?.id)
            .map((e): VideoResult => {
              const durationSec = typeof e.duration === "number" ? Math.round(e.duration) : null;
              const durationText =
                durationSec === null
                  ? null
                  : `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, "0")}`;
              return {
                id: String(e.id),
                title: e.title || "Unknown title",
                author: e.channel || e.uploader || "Unknown",
                durationText,
                durationSec,
                url: `https://www.youtube.com/watch?v=${e.id}`,
                isLive: e.live_status === "is_live" || durationSec === null
              };
            })
        );
      } catch {
        resolve([]);
      }
    });
  });
}

export interface YouTubeVideo {
  id: string;
  title: string;
  author: string | null;
  durationSec: number | null;
}

/**
 * Title, channel and length of one video, for a link the extractor could not
 * describe. When YouTube bot-checks the server's IP its watch info comes back
 * "The page needs to be reloaded" with no formats, discord-player-youtubei
 * throws on it, and every pasted link answered "Nothing found" (prod
 * 2026-12-12: 4 of 4 links). The search listing still names the video, and
 * oEmbed (no length) covers what search misses (live streams). The audio
 * itself comes from the yt-dlp chain, not from here. Null = no public listing
 * names it (askYtDlpForVideo then asks signed in).
 */
export async function findYouTubeVideo(
  id: string,
  { timeoutMs = 5000, search = searchYouTubeWithin }: { timeoutMs?: number; search?: typeof searchYouTubeWithin } = {}
): Promise<YouTubeVideo | null> {
  const listed = (await search(id, timeoutMs, 20)).find((v) => v.id === id);
  if (listed) return { id, title: listed.title, author: listed.author, durationSec: listed.durationSec };
  try {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const body = (await response.json()) as { title?: unknown; author_name?: unknown };
    if (typeof body.title !== "string" || !body.title) return null;
    return { id, title: body.title, author: typeof body.author_name === "string" ? body.author_name : null, durationSec: null };
  } catch {
    return null;
  }
}

/** Why YouTube keeps a video from the bot: the texts of play.linkRefused (utils/playFlow.ts). */
export type YouTubeRefusal = "signIn" | "blocked" | "unavailable";

/** The reason behind yt-dlp's error line for a YouTube video; null when it says nothing about the video. Pure. */
export function youTubeRefusal(message: string): YouTubeRefusal | null {
  if (/private video/i.test(message)) return "signIn";
  // "Sign in to confirm you're not a bot": about this server, not about the video.
  // The same for a bare "Please sign in", and for YouTube being down.
  if (/not a bot|please sign in|needs to be reloaded|HTTP Error (403|429|5\d\d)|rate-limited|try again later/i.test(message)) return "blocked";
  // No format to pick from: yt-dlp's trouble with a video that exists.
  if (/format is not available|no video formats/i.test(message)) return null;
  if (/video is private|members[- ]only|join this channel|confirm your age|sign in/i.test(message)) return "signIn";
  if (/unavailable|not available|not made this video available|removed|terminated|does not exist|no longer|premieres in|will begin in/i.test(message)) return "unavailable";
  return null;
}

/** The signed-in answer about a video: what it is, or why it cannot be played (null = not known). */
export type YouTubeAnswer = { video: YouTubeVideo; refused?: undefined } | { video: null; refused: YouTubeRefusal | null };

/**
 * One video as yt-dlp sees it with the bot's YouTube session: what streams
 * its audio knows it even when no public listing does. A video whose owner
 * turned embedding off answers oEmbed 401 and may miss the search too, so a
 * public link that plays fine read "Nothing found" (prod 2026-12-24: pasted 4
 * times, then uploaded as a file). ~2 s, so it is asked last.
 */
export async function askYtDlpForVideo(
  id: string,
  access: YouTubeAccess,
  { timeoutMs = 12_000, json = ytdlpJson }: { timeoutMs?: number; json?: typeof ytdlpJson } = {}
): Promise<YouTubeAnswer> {
  try {
    const info = await json(`https://www.youtube.com/watch?v=${id}`, { youtube: access, timeoutMs });
    if (typeof info?.title !== "string" || !info.title) return { video: null, refused: null };
    const durationSec = typeof info.duration === "number" && info.duration > 0 ? Math.round(info.duration) : null;
    return { video: { id, title: info.title, author: info.channel || info.uploader || null, durationSec } };
  } catch (error) {
    const message = (error as Error)?.message ?? "";
    const refused = youTubeRefusal(message);
    // YouTube's "no" is the answer; anything else (a timeout, a broken yt-dlp) is ours to look into.
    if (refused !== "signIn" && refused !== "unavailable") console.warn(`[YouTubeSearch] yt-dlp could not describe ${id}: ${message.slice(0, 200)}`);
    return { video: null, refused };
  }
}

/** searchYouTube with a deadline; resolves [] instead of exceeding it. */
export function searchYouTubeWithin(query: string, ms: number, limit = 8): Promise<VideoResult[]> {
  return Promise.race([
    searchYouTube(query, limit).catch(() => [] as VideoResult[]),
    new Promise<VideoResult[]>((resolve) => setTimeout(() => resolve([]), ms).unref())
  ]);
}

/** Warm the client at startup so the first autocomplete isn't slow. */
export function warmYouTubeSearch(): void {
  void youtubeClient().catch((error) => console.warn("[YouTubeSearch] Warm-up failed:", error?.message ?? error));
}
