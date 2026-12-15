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
 * A live station differs from a file in three ways: a dropped connection is
 * opened again in the same stream (servers drop listeners now and then), it
 * never makes the server wait for a slow reader (while the player is paused
 * old audio is dropped instead, so the connection stays open and play goes
 * on close to live), and it asks for ICY metadata, the song on air.
 */

export const HTTP_AUDIO_USER_AGENT = "BypassMusicBot/3 (+https://bypassmusicbot.com)";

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
  /** Live: the song on air, each time it changes (ICY StreamTitle). */
  onTitle?: (title: string) => void;
  fetch?: typeof fetch;
}

/** A connection that gave audio this long counts as working: the reconnect count starts over. */
const HEALTHY_MS = 60_000;

/** Why a response's content type is not playable audio, or null when it may be. */
export function audioContentProblem(contentType: string | null | undefined): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (/mpegurl|x-scpls|pls\+xml|xspf/.test(type)) return `a playlist (${type}), not audio`;
  if (type.startsWith("text/") || /json|xml|html/.test(type)) return `not audio (${type})`;
  return null;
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
  const buffered = new DownloadBuffer({ highWaterMark: opts.highWaterMark });
  const started = Date.now();

  let closed = false;
  let gotBytes = false;
  let failuresInARow = 0;
  /** Ends the connection in progress (abort the request, drop its body, clear its timers). */
  let hangUp: (() => void) | null = null;

  buffered.on("close", () => {
    closed = true;
    hangUp?.();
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

  const connect = (url: string): void => {
    if (closed) return;
    const controller = new AbortController();
    let body: Readable | null = null;
    let idle: NodeJS.Timeout | null = null;
    let connectedAt = 0;
    let done = false;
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

    fetchImpl(url, {
      signal: controller.signal,
      headers: { "User-Agent": HTTP_AUDIO_USER_AGENT, Accept: "*/*", ...(opts.live ? { "Icy-MetaData": "1" } : {}) }
    })
      .then((response) => {
        clearTimeout(headersTimer);
        if (done || closed) {
          void response.body?.cancel().catch(() => undefined);
          return;
        }
        if (!response.ok || !response.body) {
          void response.body?.cancel().catch(() => undefined);
          throw new Error(`the server answered HTTP ${response.status}`);
        }
        const problem = audioContentProblem(response.headers.get("content-type"));
        if (problem) {
          void response.body.cancel().catch(() => undefined);
          throw new Error(`the address gives ${problem}`);
        }
        const demuxer = opts.live ? new IcyDemuxer(Number(response.headers.get("icy-metaint")) || 0) : null;
        connectedAt = Date.now();
        const stream = Readable.fromWeb(response.body as import("stream/web").ReadableStream);
        body = stream;
        armIdle();
        stream.on("data", (chunk: Buffer) => {
          if (done || closed) return;
          armIdle();
          const parts = demuxer ? demuxer.push(chunk) : { audio: [chunk], titles: [] };
          for (const title of parts.titles) opts.onTitle?.(title);
          for (const audio of parts.audio) {
            if (!audio.length) continue;
            if (!gotBytes) {
              gotBytes = true;
              console.log(`[HttpAudio] ⏱️ First audio bytes in ${Date.now() - started}ms: ${opts.label}`);
            }
            // Live audio nobody reads is stale: drop it rather than make the server wait.
            if (opts.live && buffered.writableLength >= opts.highWaterMark) continue;
            if (!buffered.write(audio) && !opts.live) {
              // A file waits for FFmpeg; that wait is not the server going quiet.
              stream.pause();
              if (idle) clearTimeout(idle);
              buffered.once("drain", () => {
                if (done || closed) return;
                armIdle();
                stream.resume();
              });
            }
          }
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
  else source().then(connect, (error: Error) => fail(error));
  return buffered;
}
