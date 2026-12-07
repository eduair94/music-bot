import { spawn as nodeSpawn, type ChildProcess } from "child_process";
import { PassThrough } from "stream";

/**
 * yt-dlp audio streaming for the player.
 *
 * Time to first audio is dominated by yt-dlp, not by us. Measured on box83
 * (2026-11-30, yt-dlp 2026.11.24) with the default YouTube clients: ~1 s
 * Python start, ~1.2 s webpage, ~1.9 s JS challenge, then a forced
 * "Sleeping 4.00 seconds as required by the site" whenever the tv_samsung
 * client sees a pre-roll ad — 4-9.5 s before the first byte. Dropping
 * tv_samsung (the rest of the default set stays) gets 2.0-2.5 s with the
 * same format (Opus 251, same bitrate) on every video tested.
 *
 * Client sets rot as YouTube changes, so the fast set is only the first
 * attempt: if it exits with an error before any audio arrives, the same
 * buffer is fed from a second run with yt-dlp's own defaults (today's
 * behaviour, just slower). YTDLP_PLAYER_CLIENT overrides the fast set; set it
 * to "" to always use yt-dlp's defaults.
 */
export const FAST_PLAYER_CLIENTS = "default,-tv_samsung";

export function fastPlayerClients(env: NodeJS.ProcessEnv = process.env): string {
  return env.YTDLP_PLAYER_CLIENT ?? FAST_PLAYER_CLIENTS;
}

export interface YtDlpStreamOptions {
  cookies: boolean;
  /** youtube player_client list for the first attempt; empty = yt-dlp defaults only. */
  playerClient?: string;
  /** Memory between yt-dlp and FFmpeg (see YTDLP_BUFFER_BYTES in discordPlayer). */
  highWaterMark: number;
  label?: string;
}

export function ytdlpStreamArgs(url: string, cookies: boolean, playerClient?: string): string[] {
  return [
    "--format", "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio[ext=opus]/bestaudio*/bestaudio/best",
    "--no-playlist",
    "--no-check-certificates",
    "--no-warnings",
    "--extractor-retries", "3",
    "--socket-timeout", "15",
    "--retries", "3",
    "--fragment-retries", "3",
    "--force-ipv4",
    "--geo-bypass",
    "--js-runtimes", "node",
    ...(playerClient ? ["--extractor-args", `youtube:player_client=${playerClient}`] : []),
    "--output", "-",
    ...(cookies ? ["--cookies", "./cookies.txt"] : []),
    url,
  ];
}

/** Arg lists to try in order: the fast client set first (when set), then yt-dlp's defaults. */
export function ytdlpAttempts(url: string, cookies: boolean, playerClient?: string): string[][] {
  const plain = ytdlpStreamArgs(url, cookies);
  return playerClient ? [ytdlpStreamArgs(url, cookies, playerClient), plain] : [plain];
}

type SpawnFn = typeof nodeSpawn;

/**
 * The buffer between yt-dlp and FFmpeg. discord-player pipes it into FFmpeg
 * and never destroys it: once FFmpeg is gone (skip, stop, seek, a filter
 * change) the download would go on into a buffer nobody reads, and for a song
 * bigger than the buffer yt-dlp would stay blocked on it until the bot
 * restarts. Losing its reader ends the download.
 */
class DownloadBuffer extends PassThrough {
  private reader: (NodeJS.WritableStream & { destroy?(error?: Error): unknown }) | null = null;

  pipe<T extends NodeJS.WritableStream>(destination: T, options?: { end?: boolean }): T {
    this.reader = destination;
    const release = (): void => {
      this.destroy();
    };
    destination.once("close", release);
    // discord-player's FFmpeg stream never emits "close" (its stream state is
    // that of its child's stdio, which Node closes silently): the end of the
    // FFmpeg process is the only sign that it is gone.
    const reader = destination as NodeJS.WritableStream & { process?: ChildProcess | null };
    reader.process?.once("exit", release);
    // The download failed before discord-player got to pipe it.
    if (this.errored) this.reader.destroy?.(this.errored);
    return super.pipe(destination, options);
  }

  /**
   * The download failed. discord-player answers an error on this stream by
   * stopping FFmpeg without a word to the player, which then waits for audio
   * that never comes: a song that had not started would block the queue for
   * good. So FFmpeg's stream is given the error first: the player reports it
   * and moves on to the next song.
   */
  fail(error: Error): void {
    this.reader?.destroy?.(error);
    this.destroy(error);
  }
}

/**
 * Start yt-dlp and return its audio as a stream at once (never wait for the
 * first byte here: discord-player connects to voice in parallel, and a wait
 * lets its connection timeout fire). Failures before the first byte move on
 * to the next attempt; failures after it end the stream with an error so the
 * player skips the track instead of playing silence.
 */
export function openYtDlpStream(
  source: string | (() => Promise<string>),
  opts: YtDlpStreamOptions,
  spawn: SpawnFn = nodeSpawn
): PassThrough {
  const label = opts.label ?? (typeof source === "string" ? source : "track");
  let attempts: string[][] = [];
  // Buffer yt-dlp's output in memory rather than handing FFmpeg the raw OS
  // pipe: a pipe holds ~64KB, FFmpeg's real-time reads backpressure yt-dlp,
  // its idle HTTP connection gets dropped by YouTube and every reconnect is
  // an audible gap. With headroom yt-dlp runs flat out and usually finishes
  // the whole track early.
  const buffered = new DownloadBuffer({ highWaterMark: opts.highWaterMark });
  const started = Date.now();
  let current: ReturnType<SpawnFn> | null = null;
  let gotBytes = false;
  let closed = false;

  // The buffer is gone (its reader left, or the download failed): stop downloading too.
  buffered.on("close", () => {
    closed = true;
    current?.kill();
  });

  const run = (index: number): void => {
    if (closed) return;
    const args = attempts[index];
    const proc = spawn("yt-dlp", args, { stdio: ["ignore", "pipe", "pipe"] });
    current = proc;
    let stderr = "";
    let failed = false;

    const fail = (err: Error): void => {
      if (failed || closed) return;
      failed = true;
      if (!gotBytes && index + 1 < attempts.length) {
        console.warn(`[DiscordPlayer] ↪️ yt-dlp fast clients failed for: ${label} — ${err.message}; retrying with defaults`);
        run(index + 1);
      } else {
        console.error(`[DiscordPlayer] ❌ yt-dlp failed for: ${label} — ${err.message}`);
        buffered.fail(err);
      }
    };

    proc.stdout!.on("data", (chunk: Buffer) => {
      if (!gotBytes) {
        gotBytes = true;
        console.log(`[DiscordPlayer] ⏱️ First audio bytes in ${Date.now() - started}ms${index > 0 ? " (fallback)" : ""}: ${label}`);
      }
      if (!closed && !buffered.write(chunk)) {
        // Only reached when the 8MB headroom is full: let FFmpeg catch up.
        proc.stdout!.pause();
        buffered.once("drain", () => proc.stdout!.resume());
      }
    });
    proc.stdout!.on("error", (err) => fail(err));
    proc.stderr!.on("data", (data: Buffer) => {
      const msg = data.toString().trim();
      stderr += msg + "\n";
      if (msg.includes("ERROR")) console.error(`[DiscordPlayer] ⚠️ yt-dlp stderr: ${msg}`);
    });
    proc.on("error", (err) => fail(err));
    // `close` fires after stdout has been fully read, so every byte is already in the buffer.
    proc.on("close", (code) => {
      if (failed || closed) return;
      if (code === 0 && gotBytes) {
        buffered.end();
        return;
      }
      // Exit 0 with nothing written (a "ytsearch1:" query with no hits) is a
      // failure too: ending the stream would "finish" the song in 200 ms with
      // no notice to the listener and no error in telemetry.
      if (code === 0) {
        fail(new Error("yt-dlp exited without any audio (no search result?)"));
        return;
      }
      const line = stderr.split("\n").find((l) => l.includes("ERROR"))?.trim() || `yt-dlp exited with code ${code}`;
      fail(new Error(line));
    });
  };

  // A lazily matched song resolves its URL first (YouTube Music lookup, ~0.5 s).
  if (typeof source === "string") {
    attempts = ytdlpAttempts(source, opts.cookies, opts.playerClient);
    run(0);
  } else {
    source().then(
      (url) => {
        attempts = ytdlpAttempts(url, opts.cookies, opts.playerClient);
        run(0);
      },
      (err: Error) => buffered.fail(err)
    );
  }
  return buffered;
}
