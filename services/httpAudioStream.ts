import { Readable } from "stream";
import { safeFetch } from "../utils/safeFetch";
import { IcyDemuxer } from "./stations/icy";
import { DownloadBuffer } from "./ytdlpStream";

/**
 * Audio over plain HTTP for the player: internet radio stations (live, no
 * end) and podcast episodes (a file). Like yt-dlp's stream
 * (services/ytdlpStream.ts) it returns at once and fills a DownloadBuffer
 * that discord-player pipes into FFmpeg, so:
 *  - a station or file that cannot be played fails that stream, and the
 *    player reports the song as failed and moves on (never a silent song);
 *  - the download stops when FFmpeg is gone (skip, stop, seek, effects).
 *
 * A live station differs from a file:
 *  - a dropped connection is opened again in the same stream (servers drop
 *    listeners now and then);
 *  - it never makes the server wait for a slow reader: while the player is
 *    paused old audio is dropped, so play goes on close to live; paused for
 *    long (24/7 with everyone gone), the station is hung up and called
 *    again from its live edge once the player reads again;
 *  - it asks for ICY metadata, the song on air (at most one title per
 *    `titleIntervalMs` reaches `onTitle`);
 *  - a server sending far faster than real time is hung up.
 * A file that breaks off is resumed where it stopped, when its server takes
 * byte ranges.
 */

export const HTTP_AUDIO_USER_AGENT = "BypassMusicBot/3 (+https://bypassmusicbot.com)";

/**
 * Smallest ICY metadata interval taken. Real stations use 8192 or 16000
 * bytes; a few bytes would mean a metadata block (and its work) every few
 * bytes of audio, so such a station is asked again without metadata.
 */
export const MIN_METAINT = 256;
/** Live audio held for FFmpeg (~30 s of a 128 kbps station): what does not fit while the player is paused is dropped. */
export const LIVE_BUFFER_BYTES = 512 * 1024;
/**
 * Least bitrate assumed for a live stream's rate cap. Listed bitrates are
 * often 0 or lower than what is sent; this still lets lossless streams through.
 */
const MIN_ASSUMED_KBPS = 512;
/** A live stream may send this many times its bitrate (after its connect burst) before it is hung up. */
const RATE_HEADROOM = 4;

/** `maxBytesPerSecond` for a live stream that says it sends `kbps` (0: unknown). */
export function liveRateCap(kbps: number | null | undefined): number {
  return (RATE_HEADROOM * Math.max(Number(kbps) || 0, MIN_ASSUMED_KBPS) * 1000) / 8;
}

/** What a station may send at once on connecting (servers burst their buffer) before its rate counts. */
const LIVE_BURST_BYTES = 1024 * 1024;

export interface HttpAudioOptions {
  /** A live station (see above); false for a file. */
  live: boolean;
  /**
   * Memory between the download and FFmpeg. A file waits when it is full; a
   * live station drops what does not fit, so keep it small for those (it is
   * the audio heard late after a long pause).
   */
  highWaterMark: number;
  /** Name for the logs. */
  label: string;
  /** Wait at most this long for the server's answer (default 15 s). */
  headersTimeoutMs?: number;
  /** A connection that sends nothing for this long has failed (default 20 s; a file waiting for its reader is not counted). */
  idleTimeoutMs?: number;
  /** Live: times in a row a dropped connection is opened again (default 3; a connection that played a minute resets the count). */
  reconnects?: number;
  reconnectDelayMs?: number;
  /** Live: the song on air, when it changes (ICY StreamTitle), at most once per `titleIntervalMs`. */
  onTitle?: (title: string) => void;
  /** Live: least time between two `onTitle` calls (default 5 s; the latest title is passed on after the wait). */
  titleIntervalMs?: number;
  /** Live: most bytes per second a station may send after its connect burst; faster fails the stream (default: no limit). */
  maxBytesPerSecond?: number;
  /** Live: a station nobody has read for this long is hung up until reading resumes (default 60 s). */
  parkAfterMs?: number;
  /** File: times in a row a broken download is resumed where it stopped, when the server takes ranges (default 2; RESUMED_BYTES of audio reset the count). */
  resumes?: number;
  fetch?: typeof fetch;
}

/** A connection that gave audio this long counts as working: the reconnect count starts over. */
const HEALTHY_MS = 60_000;

/**
 * A resumed file download that gave this much counts as working: the resume
 * count starts over. An episode longer than the buffer loses its connection
 * in every pause of the download, so a count for the whole file ended a
 * two-hour episode at minute 27.
 */
const RESUMED_BYTES = 64 * 1024;

/** Why a response's content type is not playable audio, or null when it may be. */
export function audioContentProblem(contentType: string | null | undefined): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (/mpegurl|x-scpls|pls\+xml|xspf/.test(type)) return `a playlist (${type}), not audio`;
  if (/^(text|image|font)\//.test(type) || /json|xml|html|pdf|zip|msword|rtf|ms-excel|ms-powerpoint|opendocument|7z|rar/.test(type)) return `not audio (${type})`;
  return null;
}

/** `onTitle` at most once per `intervalMs`; a title that comes sooner waits, and only the latest is passed on. */
function titleThrottle(onTitle: ((title: string) => void) | undefined, intervalMs: number) {
  let last = 0;
  let pending: string | null = null;
  let timer: NodeJS.Timeout | null = null;
  const emit = (title: string): void => {
    last = Date.now();
    onTitle?.(title);
  };
  return {
    push(title: string): void {
      if (!onTitle) return;
      const wait = last + intervalMs - Date.now();
      if (wait <= 0 && !timer) return emit(title);
      pending = title;
      timer ??= setTimeout(() => {
        timer = null;
        const latest = pending;
        pending = null;
        if (latest) emit(latest);
      }, Math.max(0, wait)).unref();
    },
    cancel(): void {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    }
  };
}

/** Whether the server behind `url` sends the first bytes of something that may be audio within `timeoutMs`. Hangs up then. */
export async function answersWithAudio(url: string, timeoutMs: number, fetchImpl: typeof fetch = safeFetch): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("no answer")), timeoutMs);
  try {
    const response = await fetchImpl(url, { headers: { "User-Agent": HTTP_AUDIO_USER_AGENT, Accept: "*/*" }, signal: controller.signal });
    const reader = response.body?.getReader();
    if (!reader || !response.ok || audioContentProblem(response.headers.get("content-type"))) return false;
    // A station off the air can still answer, and then send nothing.
    for (;;) {
      const { done, value } = await reader.read();
      if (done || value.length > 0) return !done;
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Start fetching `source` (a URL, or a lookup that gives one) and return its
 * audio as a stream at once. See HttpAudioOptions.
 */
export function openHttpAudioStream(source: string | (() => Promise<string>), opts: HttpAudioOptions): DownloadBuffer {
  // Station and episode addresses come from outside: public addresses only (utils/safeFetch.ts).
  const fetchImpl = opts.fetch ?? safeFetch;
  const headersTimeoutMs = opts.headersTimeoutMs ?? 15_000;
  const idleTimeoutMs = opts.idleTimeoutMs ?? 20_000;
  const maxReconnects = opts.reconnects ?? 3;
  const parkAfterMs = opts.parkAfterMs ?? 60_000;
  const maxResumes = opts.resumes ?? 2;
  const buffered = new DownloadBuffer({ highWaterMark: opts.highWaterMark });
  const titles = titleThrottle(opts.onTitle, opts.titleIntervalMs ?? 5_000);
  const started = Date.now();

  let closed = false;
  let gotBytes = false;
  let failuresInARow = 0;
  /** Live: false once a station answered with a metadata interval too small to take. */
  let askMetadata = opts.live;
  /** File: bytes handed on, its full length when known, whether its server takes ranges, resumes used. */
  let received = 0;
  let total = 0;
  let rangeable = false;
  let resumesUsed = 0;
  /** Ends the connection in progress (abort the request, drop its body, clear its timers). */
  let hangUp: (() => void) | null = null;
  /** Live: set while the station is hung up for a paused player. */
  let parked: NodeJS.Timeout | null = null;

  buffered.on("close", () => {
    closed = true;
    hangUp?.();
    if (parked) clearInterval(parked);
    titles.cancel();
  });
  // A connection can be refused before discord-player has piped the buffer into
  // FFmpeg: `fail` keeps the error for that reader (DownloadBuffer.pipe), and an
  // error event with no listener yet would otherwise take the process down.
  buffered.on("error", () => undefined);

  const fail = (error: Error): void => {
    if (closed) return;
    console.error(`[HttpAudio] ❌ ${opts.label}: ${error.message}`);
    buffered.fail(error);
  };

  /** Hang up a station nobody reads; call it again from its live edge once the buffer is being read. */
  const park = (url: string): void => {
    hangUp?.();
    console.log(`[HttpAudio] ⏸️ ${opts.label}: not read for ${Math.round(parkAfterMs / 1000)} s; hung up until playback resumes`);
    parked = setInterval(() => {
      if (closed || buffered.writableLength >= opts.highWaterMark / 2) return;
      if (parked) clearInterval(parked);
      parked = null;
      connect(url);
    }, Math.min(1000, parkAfterMs));
    parked.unref();
  };

  const connect = (url: string, offset = 0): void => {
    if (closed) return;
    const controller = new AbortController();
    let body: Readable | null = null;
    let idle: NodeJS.Timeout | null = null;
    let connectedAt = 0;
    let done = false;
    /** Live: bytes this connection sent, and since when the reader has not kept up (0: it has). */
    let connectionBytes = 0;
    let droppingSince = 0;
    const headersTimer = setTimeout(() => controller.abort(new Error(`no answer in ${headersTimeoutMs / 1000} s`)), headersTimeoutMs);
    hangUp = () => {
      done = true;
      clearTimeout(headersTimer);
      if (idle) clearTimeout(idle);
      controller.abort();
      body?.destroy();
    };

    /** This connection is over: `error` null = the server ended it. */
    const over = (error: Error | null): void => {
      if (done || closed) return;
      hangUp?.();
      if (!opts.live) {
        // A file that broke off (or ended short of its length) goes on from where it stopped.
        const short = total > 0 && received < total;
        if ((error || short) && gotBytes && rangeable && resumesUsed < maxResumes) {
          resumesUsed++;
          console.warn(`[HttpAudio] ↪️ ${opts.label}: ${error?.message ?? "ended early"}; resuming at byte ${received} (${resumesUsed}/${maxResumes})`);
          setTimeout(() => connect(url, received), opts.reconnectDelayMs ?? 1000).unref();
          return;
        }
        if (error) fail(error);
        else if (gotBytes) buffered.end();
        else fail(new Error("the server sent no audio"));
        return;
      }
      if (connectedAt && Date.now() - connectedAt >= HEALTHY_MS) failuresInARow = 0;
      // A station that never sent audio is not reopened: it is broken, not dropped.
      if (gotBytes && failuresInARow < maxReconnects) {
        failuresInARow++;
        console.warn(`[HttpAudio] ↪️ ${opts.label}: ${error?.message ?? "connection closed"}; reconnecting (${failuresInARow}/${maxReconnects})`);
        setTimeout(() => connect(url), opts.reconnectDelayMs ?? 1000).unref();
        return;
      }
      fail(error && !gotBytes ? error : new Error(`the station stopped sending audio${error ? ` (${error.message})` : ""}`));
    };

    const armIdle = (): void => {
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => over(new Error(`no audio for ${Math.round(idleTimeoutMs / 1000)} s`)), idleTimeoutMs);
    };

    /** Live audio: written while the reader keeps up, dropped (and in the end hung up) while it does not. */
    const writeLive = (audio: Buffer): void => {
      if (buffered.writableLength < opts.highWaterMark) {
        droppingSince = 0;
        buffered.write(audio);
        return;
      }
      droppingSince ||= Date.now();
      if (Date.now() - droppingSince >= parkAfterMs) park(url);
    };

    /** File audio: the download waits while FFmpeg is behind; that wait is not the server going quiet. */
    const writeFile = (audio: Buffer, stream: Readable): void => {
      received += audio.length;
      if (received - offset >= RESUMED_BYTES) resumesUsed = 0;
      if (buffered.write(audio)) return;
      stream.pause();
      if (idle) clearTimeout(idle);
      buffered.once("drain", () => {
        if (done || closed) return;
        armIdle();
        stream.resume();
      });
    };

    fetchImpl(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": HTTP_AUDIO_USER_AGENT,
        Accept: "*/*",
        ...(askMetadata ? { "Icy-MetaData": "1" } : {}),
        ...(offset ? { Range: `bytes=${offset}-` } : {})
      }
    })
      .then((response) => {
        clearTimeout(headersTimer);
        const drop = (): void => void response.body?.cancel().catch(() => undefined);
        if (done || closed) return drop();
        if (!response.ok || !response.body) {
          drop();
          throw new Error(`the server answered HTTP ${response.status}`);
        }
        if (offset && response.status !== 206) {
          drop();
          throw new Error(`the server cannot resume the download (HTTP ${response.status})`);
        }
        const problem = audioContentProblem(response.headers.get("content-type"));
        if (problem) {
          drop();
          throw new Error(`the address gives ${problem}`);
        }
        const metaint = askMetadata ? Number(response.headers.get("icy-metaint")) || 0 : 0;
        if (metaint > 0 && metaint < MIN_METAINT) {
          drop();
          hangUp?.();
          console.warn(`[HttpAudio] ↪️ ${opts.label}: metadata every ${metaint} bytes; asking again without it`);
          askMetadata = false;
          connect(url);
          return;
        }
        if (!opts.live && !offset) {
          total = Number(response.headers.get("content-length")) || 0;
          rangeable = /\bbytes\b/i.test(response.headers.get("accept-ranges") ?? "");
        }
        const demuxer = metaint > 0 ? new IcyDemuxer(metaint) : null;
        connectedAt = Date.now();
        const stream = Readable.fromWeb(response.body as import("stream/web").ReadableStream);
        body = stream;
        armIdle();
        stream.on("data", (chunk: Buffer) => {
          if (done || closed) return;
          armIdle();
          if (opts.live && opts.maxBytesPerSecond) {
            connectionBytes += chunk.length;
            if (connectionBytes > LIVE_BURST_BYTES + (opts.maxBytesPerSecond * (Date.now() - connectedAt)) / 1000) {
              hangUp?.();
              fail(new Error("the station sends audio faster than it plays"));
              return;
            }
          }
          const { audio, titles: found } = demuxer ? demuxer.push(chunk) : { audio: chunk, titles: [] };
          for (const title of found) titles.push(title);
          if (!audio.length) return;
          if (!gotBytes) {
            gotBytes = true;
            console.log(`[HttpAudio] ⏱️ First audio bytes in ${Date.now() - started}ms: ${opts.label}`);
          }
          if (opts.live) writeLive(audio);
          else writeFile(audio, stream);
        });
        stream.on("error", (error) => over(error));
        stream.on("end", () => over(null));
      })
      .catch((error: Error) => {
        clearTimeout(headersTimer);
        const reason = controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason : error;
        over(reason);
      });
  };

  if (typeof source === "string") connect(source);
  else source().then((url) => connect(url), (error: Error) => fail(error));
  return buffered;
}
