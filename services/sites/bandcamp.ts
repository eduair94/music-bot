import { safeFetch } from "../../utils/safeFetch";
import { HTTP_AUDIO_USER_AGENT } from "../httpAudioStream";

/**
 * Bandcamp songs and albums, read from their public page. Not through yt-dlp:
 * its Bandcamp reader poses as a browser, and since 2026-12 Bandcamp answers
 * that with a "client challenge", so every Bandcamp link gave nothing. A
 * request that says who it is gets the page any visitor gets, whose
 * `data-tralbum` holds each song's title, length and 128 kbps stream.
 *
 * The stream's address expires, so it is read again when a song starts.
 */

/** The largest page read: a 24-song album is 0.4 MB. */
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

interface Song {
  title?: string | null;
  artist?: string | null;
  /** Seconds. */
  duration?: number | null;
  title_link?: string | null;
  /** Null for a song that cannot be heard yet (pre-order) or only by buyers. */
  file?: Record<string, string> | null;
}

interface Page {
  artist?: string | null;
  art_id?: number | null;
  current?: { title?: string | null } | null;
  trackinfo?: Song[] | null;
}

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'" };
const unescapeAttribute = (value: string): string => value.replace(/&(quot|amp|lt|gt|#39|#x27);/gi, (_, name: string) => ENTITIES[name.toLowerCase()]);

async function readText(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_PAGE_BYTES) throw new Error("the Bandcamp page is too large");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

async function readPage(url: string, fetchImpl: typeof fetch): Promise<Page> {
  const response = await fetchImpl(url, { headers: { "User-Agent": HTTP_AUDIO_USER_AGENT, Accept: "text/html" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`Bandcamp: HTTP Error ${response.status}`);
  }
  const data = /\sdata-tralbum="([^"]*)"/.exec(await readText(response))?.[1];
  if (!data) throw new Error("Bandcamp: the page has no songs in it");
  return JSON.parse(unescapeAttribute(data)) as Page;
}

const streamOf = (song: Song): string | null => Object.values(song.file ?? {}).find((address) => /^https:\/\//i.test(address)) ?? null;

/** A song or album as yt-dlp would describe it (services/sites/info.ts reads both), without the songs nobody can stream. */
export async function describeBandcamp(url: string, fetchImpl: typeof fetch = safeFetch): Promise<Record<string, unknown>> {
  const page = await readPage(url, fetchImpl);
  const songs = (page.trackinfo ?? []).filter(streamOf);
  if (!songs.length) throw new Error("Bandcamp: no song here can be streamed");
  const thumbnail = page.art_id ? `https://f4.bcbits.com/img/a${String(page.art_id).padStart(10, "0")}_5.jpg` : undefined;
  const described = songs.map((song) => ({
    track: song.title,
    artist: song.artist || page.artist,
    duration: song.duration,
    thumbnail,
    webpage_url: song.title_link ? new URL(song.title_link, url).href : url
  }));
  if (!new URL(url).pathname.startsWith("/album/")) return described[0];
  return { _type: "playlist", title: page.current?.title, uploader: page.artist, thumbnail, entries: described };
}

/** Where a song's audio is right now. */
export async function bandcampAudio(url: string, fetchImpl: typeof fetch = safeFetch): Promise<string> {
  const song = (await readPage(url, fetchImpl)).trackinfo?.[0];
  const address = song && streamOf(song);
  if (!address) throw new Error("Bandcamp: this song cannot be streamed");
  return address;
}
