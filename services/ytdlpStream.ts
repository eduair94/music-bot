import { spawn as nodeSpawn, type ChildProcess } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PassThrough, Readable } from "stream";
import { isSoundCloudUrl } from "./soundcloud";
import { youTubeAccessArgs, YTDLP_NETWORK_ARGS } from "./ytdlpJson";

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
  /** yt-dlp's format selector for `source` (default: YOUTUBE_AUDIO_FORMAT, which its `alternate` always gets). */
  format?: string;
  /** Memory between yt-dlp and FFmpeg (see YTDLP_BUFFER_BYTES in discordPlayer). */
  highWaterMark: number;
  label?: string;
  /**
   * The address of the song's audio fetched elsewhere (services/youtubeRemote:
   * our data API, with its account pool and proxies). Tried after the fast
   * local run fails, before yt-dlp's slow defaults.
   */
  remote?: (source: string) => Promise<string>;
  /** YouTube asked this server to "confirm you're not a bot": it does so for every song, for hours. */
  onBotCheck?: () => void;
  /** The first audio of the song arrived (once): how long it took, and which way it came. */
  onFirstAudio?: (fetched: SongFetch) => void;
  /**
   * Another upload of the same song when this one cannot be played at all
   * (age-restricted, removed, private) or every way to fetch it failed; null
   * when there is none. Its URL goes through the same attempts, once.
   */
  alternate?: (failedSource: string) => Promise<string | null>;
  /**
   * The same recording in another upload, looked for while `remote` works on
   * a video YouTube refuses; null when there is none.
   */
  twin?: (failedSource: string) => Promise<Twin | null>;
}

/** Another upload of the recording asked for; `use` is called once its audio is what plays. */
export interface Twin {
  url: string;
  use: () => void;
}

/**
 * How long the data API may take, on a video YouTube refuses, before the same
 * recording in another upload plays instead. What it has stored it answers in
 * 0.3-1 s; what it has to download takes 13-19 s (production, 2027-01-01).
 */
export const REMOTE_HEAD_START_MS = 1_000;
/** A refusal the data API answers at once (a stored copy, a service it does not know) costs no search. */
const TWIN_SEARCH_AFTER_MS = 250;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** YouTube's audio-only formats, Opus first; anything with sound as a last resort. */
export const YOUTUBE_AUDIO_FORMAT = "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio[ext=opus]/bestaudio*/bestaudio/best";

/**
 * How many times in a row a download may lose its connection without getting
 * any audio before it is given up.
 *
 * yt-dlp counts its `--retries` over the whole download and never starts
 * over. A song longer than the memory buffer is downloaded in bursts, and the
 * connection dies in each pause (about every 17 min at 130 kbps), so with
 * `--retries 3` the fourth loss ended every song at minute 66-88, however
 * well it was going. yt-dlp therefore gets a budget no song uses up
 * (LONG_DOWNLOAD_RETRIES), and the losses in a row are counted here.
 */
export const RETRIES_IN_A_ROW = 3;
const LONG_DOWNLOAD_RETRIES = "100";
/** What yt-dlp says when it lost the connection and connects again. */
const LOST_CONNECTION = /^\[download\] Got error: (.*?)\.? Retrying \(/;

export function ytdlpStreamArgs(url: string, cookies: boolean, playerClient?: string, format: string = YOUTUBE_AUDIO_FORMAT): string[] {
  return [
    "--format", format,
    "--no-playlist",
    "--no-check-certificates",
    "--no-warnings",
    "--extractor-retries", "3",
    "--retries", LONG_DOWNLOAD_RETRIES,
    "--fragment-retries", "3",
    ...YTDLP_NETWORK_ARGS,
    // Its cookies.txt path is absolute: each run's working directory is a temp directory of its own (runYtDlp).
    ...youTubeAccessArgs({ cookies, playerClient }),
    "--output", "-",
    url,
  ];
}

/**
 * Arg lists to try in order: the fast client set first (when set), then
 * yt-dlp's defaults. The client set only means something to YouTube: a
 * SoundCloud song has one way, and a second run would fail the same way.
 */
export function ytdlpAttempts(url: string, cookies: boolean, playerClient?: string, format?: string): string[][] {
  const plain = ytdlpStreamArgs(url, cookies, undefined, format);
  return playerClient && !isSoundCloudUrl(url) ? [ytdlpStreamArgs(url, cookies, playerClient, format), plain] : [plain];
}

/** One way to get a song's audio. */
export type Attempt =
  | { kind: "ytdlp"; args: string[]; source: string }
  | { kind: "remote"; source: string }
  | { kind: "alternate"; source: string };

/**
 * Every way to get `source`, in order: the fast local yt-dlp run (~2 s), the
 * data API (~0.5-6 s, other accounts and IPs), yt-dlp's slow defaults
 * (8-19 s), then another upload of the same song. Without a fast client set
 * the local run is the defaults one, and it goes first.
 */
export function planAttempts(source: string, opts: Pick<YtDlpStreamOptions, "cookies" | "playerClient" | "format" | "remote" | "alternate">): Attempt[] {
  const [first, ...rest] = ytdlpAttempts(source, opts.cookies, opts.playerClient, opts.format).map((args): Attempt => ({ kind: "ytdlp", args, source }));
  return [
    first,
    ...(opts.remote ? [{ kind: "remote", source } as Attempt] : []),
    ...rest,
    ...(opts.alternate ? [{ kind: "alternate", source } as Attempt] : []),
  ];
}

/**
 * A failure no other local run can fix: YouTube refuses the video itself
 * (age gate, removed, private, blocked by its owner or in this country, for
 * paying YouTube Music members only), or SoundCloud only has
 * the song copy-protected. The remaining local
 * yt-dlp runs are skipped; the data API (signed-in accounts) and another
 * upload still get their turn.
 */
export function isVideoUnplayable(message: string): boolean {
  return /confirm your age|age[- ]restricted|AGE_RESTRICTED|inappropriate for some users|private video|video[ _]unavailable|has been removed|no longer available|account associated with this video has been terminated|copyright claim|members-only|join this channel|Music Premium members|available in your country|DRM protected/i.test(
    message
  );
}

/** YouTube refusing this server's address, whatever the video ("Sign in to confirm you’re not a bot"). */
export function isBotCheck(message: string): boolean {
  return /confirm you.{1,3}re not a bot/i.test(message);
}

/**
 * How a song's audio was got. `by`: "fast" = the first local yt-dlp run, what
 * every song should be; "remote" = the data API; "slow" = a later yt-dlp run;
 * "alternate" = another upload. `why` the first way failed: YouTube refused
 * this server ("botCheck"), the video itself ("refused"), or anything else.
 */
export interface SongFetch {
  ms: number;
  by: "fast" | "remote" | "slow" | "alternate";
  why?: "botCheck" | "refused" | "other";
}

function whyFailed(error: Error | null): Pick<SongFetch, "why"> {
  if (!error) return {};
  return { why: isBotCheck(error.message) ? "botCheck" : isVideoUnplayable(error.message) ? "refused" : "other" };
}

type SpawnFn = typeof nodeSpawn;

/**
 * Makes destroying discord-player's FFmpeg stream end its process and close
 * the pipes to it. The stream uses its process's stdin and stdout streams'
 * state as its own, and that goes wrong twice:
 *
 * - Destroying it marks both pipes as destroyed without closing them, and
 *   Node's own cleanup then passes over them. Each skipped or stopped song
 *   left two sockets open, and through their listeners its whole download in
 *   memory (production, 2026-12-29: 189 sockets and 319 MB after 10 h).
 *   `destroy()` does nothing on them any more; `_destroy` is the step it skips.
 * - Once FFmpeg has the whole file (a song's last ~11 s) Node closes stdin,
 *   and the stream counts as destroyed: destroying it did nothing at all, and
 *   FFmpeg stayed until the bot restarted.
 *
 * A song that ends by itself is not destroyed: its last seconds are still to be read.
 * In those last seconds only discord-player's filter chain calls destroy(): with it turned off
 * (disableFilterer, disableVolume and disableEqualizer) FFmpeg would be left running again.
 */
function endWithStream(stream: { destroy?(error?: Error): unknown }, ffmpeg: ChildProcess): void {
  const destroy = stream.destroy?.bind(stream);
  if (!destroy) return;
  const closePipes = (): void => {
    for (const pipe of [ffmpeg.stdin, ffmpeg.stdout]) pipe?._destroy(null, () => undefined);
  };
  let left = false;
  stream.destroy = (error) => {
    const result = destroy(error);
    if (left) return result;
    left = true;
    if (ffmpeg.exitCode !== null || ffmpeg.signalCode !== null) closePipes();
    else {
      ffmpeg.once("exit", closePipes);
      ffmpeg.kill("SIGKILL");
    }
    return result;
  };
}

/**
 * The buffer between yt-dlp and FFmpeg. discord-player pipes it into FFmpeg
 * and never destroys it: once FFmpeg is gone (skip, stop, seek, a filter
 * change) the download would go on into a buffer nobody reads, and for a song
 * bigger than the buffer yt-dlp would stay blocked on it until the bot
 * restarts. Losing its reader ends the download. Radio stations and podcast
 * episodes (services/httpAudioStream.ts) go through the same buffer.
 */
export class DownloadBuffer extends PassThrough {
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
    const { process: ffmpeg } = destination as { process?: ChildProcess | null };
    ffmpeg?.once("exit", release);
    if (ffmpeg) endWithStream(this.reader, ffmpeg);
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
 * Start fetching a song and return its audio as a stream at once (never wait
 * for the first byte here: discord-player connects to voice in parallel, and
 * a wait lets its connection timeout fire). The attempts of planAttempts run
 * one after the other until one gives audio; a failure after audio started
 * ends the stream with an error so the player skips the track instead of
 * playing silence.
 */
export function openYtDlpStream(
  source: string | (() => Promise<string>),
  opts: YtDlpStreamOptions,
  spawn: SpawnFn = nodeSpawn,
  fetchAudio: (url: string, signal: AbortSignal) => Promise<Readable> = fetchAudioStream
): PassThrough {
  const label = opts.label ?? (typeof source === "string" ? source : "track");
  let attempts: Attempt[] = [];
  // Buffer the audio in memory rather than handing FFmpeg the raw OS pipe: a
  // pipe holds ~64KB, FFmpeg's real-time reads backpressure yt-dlp, its idle
  // HTTP connection gets dropped by YouTube and every reconnect is an audible
  // gap. With headroom the download runs flat out and usually finishes the
  // whole track early.
  const buffered = new DownloadBuffer({ highWaterMark: opts.highWaterMark });
  const started = Date.now();
  let stop: (() => void) | null = null;
  let gotBytes = false;
  let closed = false;
  let alternated = false;
  let twin: Twin | null = null;
  /** The attempt whose audio counts; one left behind for another upload is not listened to any more. */
  let current = 0;
  let firstError: Error | null = null;
  /** Videos YouTube refuses to this server: every local run of theirs fails. */
  const refusedVideos = new Set<string>();
  /** The data API gave the song's address: its audio is on the way. */
  let remoteAnswered = false;

  // The buffer is gone (its reader left, or the download failed): stop downloading too.
  buffered.on("close", () => {
    closed = true;
    stop?.();
  });

  /** Move on from attempt `index` after `err`: the next useful attempt, or the end. */
  const next = (index: number, err: Error): void => {
    if (closed || index !== current) return;
    firstError ??= err;
    if (gotBytes) {
      console.error(`[DiscordPlayer] ❌ Audio broke off for: ${label} — ${err.message}`);
      buffered.fail(err);
      return;
    }
    if (isBotCheck(err.message)) opts.onBotCheck?.();
    let to = index + 1;
    // This box cannot play the video itself (age gate, removed, private): another
    // local run won't either. The data API still gets its turn, since its
    // signed-in accounts pass an age gate; then another upload.
    // The data API's own "unavailable" says nothing about a local run: for a
    // searched song it may be about another video. Only its age gate does.
    const failed = attempts[index];
    if (failed.kind === "ytdlp" ? isVideoUnplayable(err.message) : /AGE_RESTRICTED/.test(err.message)) refusedVideos.add(failed.source);
    while (attempts[to]?.kind === "ytdlp" && refusedVideos.has(attempts[to].source)) to++;
    if (to < attempts.length) {
      console.warn(`[DiscordPlayer] ↪️ ${describe(attempts[index])} failed for: ${label} — ${err.message}; trying ${describe(attempts[to])}`);
      const attempt = attempts[to];
      run(to);
      if (attempt.kind === "remote" && !alternated && refusedVideos.has(attempt.source)) void lookForTwin(to, attempt.source);
      return;
    }
    console.error(`[DiscordPlayer] ❌ yt-dlp failed for: ${label} — ${err.message}`);
    buffered.fail(firstError && isVideoUnplayable(firstError.message) ? firstError : err);
  };

  /** Hand audio to the buffer; false when it is full and the producer should wait for drain. */
  const take = (chunk: Buffer, index: number): boolean => {
    if (!gotBytes) {
      gotBytes = true;
      // A song that looked at another upload may still play the first one, from the data API.
      const elsewhere = attempts[index].source !== attempts[0].source;
      if (elsewhere) twin?.use();
      const how = index === 0 ? "" : ` (${elsewhere ? "alternate, " : ""}${describe(attempts[index])})`;
      const ms = Date.now() - started;
      console.log(`[DiscordPlayer] ⏱️ First audio bytes in ${ms}ms${how}: ${label}`);
      const by = elsewhere ? "alternate" : attempts[index].kind === "remote" ? "remote" : index === 0 ? "fast" : "slow";
      opts.onFirstAudio?.({ ms, by, ...whyFailed(firstError) });
    }
    return closed || buffered.write(chunk);
  };

  const runYtDlp = (index: number, args: string[]): void => {
    // Fragmented formats (HLS: Twitch, Vimeo, some YouTube) are written to "--Frag<n>" files in
    // yt-dlp's working directory while it pipes them out, and left there when it is killed (a skip).
    // A directory of its own per run keeps concurrent downloads apart and goes when the run ends.
    // No temp folder (full disk, no file handles) must not leave the song waiting forever:
    // run in the app folder as before, and only the partial-file cleanup is lost.
    let workDir: string | null = null;
    try {
      workDir = mkdtempSync(join(tmpdir(), "bypass-ytdlp-"));
    } catch (err) {
      console.warn(`[DiscordPlayer] No temp folder for yt-dlp (${(err as Error).message}); running in the app folder`);
    }
    const removeWorkDir = (): void => {
      if (!workDir) return;
      try {
        rmSync(workDir, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        console.warn(`[DiscordPlayer] Could not remove ${workDir}: ${(err as Error).message}`);
      }
    };
    let proc: ChildProcess;
    try {
      proc = spawn("yt-dlp", args, { stdio: ["ignore", "pipe", "pipe"], cwd: workDir ?? undefined });
    } catch (err) {
      // Thrown inside an event handler or a promise callback on fallback runs: hand it to the
      // attempt chain, which fails the buffer, instead of letting it escape and hang the song.
      removeWorkDir();
      next(index, err as Error);
      return;
    }
    stop = () => proc.kill();
    let stderr = "";
    let unfinishedLine = "";
    let lossesInARow = 0;
    let failed = false;
    const fail = (err: Error): void => {
      if (failed || closed) return;
      failed = true;
      next(index, err);
    };

    proc.stdout!.on("data", (chunk: Buffer) => {
      if (failed) return;
      lossesInARow = 0;
      if (!take(chunk, index)) {
        // Only reached when the buffer's headroom is full: let FFmpeg catch up.
        proc.stdout!.pause();
        buffered.once("drain", () => proc.stdout!.resume());
      }
    });
    proc.stdout!.on("error", (err) => fail(err));
    proc.stderr!.on("data", (data: Buffer) => {
      const text = data.toString();
      const msg = text.trim();
      stderr += msg + "\n";
      const lines = (unfinishedLine + text).split(/\r?\n/);
      unfinishedLine = lines.pop() ?? "";
      for (const line of lines) {
        const lost = LOST_CONNECTION.exec(line);
        if (!lost || ++lossesInARow <= RETRIES_IN_A_ROW) continue;
        fail(new Error(`ERROR: [download] Got error: ${lost[1]}. Giving up after ${RETRIES_IN_A_ROW} retries`));
        proc.kill();
        return;
      }
      if (msg.includes("ERROR")) console.error(`[DiscordPlayer] ⚠️ yt-dlp stderr: ${msg}`);
    });
    proc.on("error", (err) => {
      removeWorkDir();
      fail(err);
    });
    // `close` fires after stdout has been fully read, so every byte is already in the buffer.
    proc.on("close", (code) => {
      removeWorkDir();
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

  const runRemote = (index: number, from: string): void => {
    remoteAnswered = false;
    const controller = new AbortController();
    stop = () => controller.abort();
    let failed = false;
    const fail = (err: Error): void => {
      if (failed || closed) return;
      failed = true;
      next(index, err);
    };
    opts.remote!(from)
      .then((url) => {
        if (closed || index !== current) return null;
        remoteAnswered = true;
        return fetchAudio(url, controller.signal);
      })
      .then((body) => {
        if (!body) return;
        stop = () => {
          controller.abort();
          body.destroy();
        };
        body.on("data", (chunk: Buffer) => {
          if (!take(chunk, index)) {
            body.pause();
            buffered.once("drain", () => body.resume());
          }
        });
        body.on("error", (err) => fail(err));
        body.on("end", () => {
          if (failed || closed) return;
          if (gotBytes) buffered.end();
          else fail(new Error("remote audio file was empty"));
        });
      })
      .catch((err: Error) => fail(err));
  };

  /** While the data API downloads a refused video: play the same recording from another upload as soon as one is known. */
  const lookForTwin = async (index: number, from: string): Promise<void> => {
    const overtaken = (): boolean => closed || remoteAnswered || index !== current;
    await wait(TWIN_SEARCH_AFTER_MS);
    if (!opts.twin || overtaken()) return;
    const [found] = await Promise.all([opts.twin(from).catch(() => null), wait(REMOTE_HEAD_START_MS - TWIN_SEARCH_AFTER_MS)]);
    if (!found || overtaken()) return;
    const leaveRemote = stop;
    console.log(`[DiscordPlayer] 🔁 Same recording in another upload: ${label} → ${found.url}`);
    alternated = true;
    twin = found;
    // Should that upload fail as well, the data API has had time to fetch the first one.
    const [fast, ...rest] = planAttempts(found.url, { ...opts, format: undefined, alternate: undefined });
    attempts = [...attempts.slice(0, index + 1), fast, { kind: "remote", source: from }, ...rest];
    run(index + 1);
    leaveRemote?.();
  };

  const runAlternate = (index: number, from: string): void => {
    alternated = true;
    stop = null;
    opts.alternate!(from).then(
      (url) => {
        if (closed) return;
        if (!url) {
          next(index, firstError ?? new Error("no other upload of this song"));
          return;
        }
        console.log(`[DiscordPlayer] 🔁 Playing another upload of: ${label} → ${url}`);
        // The other upload (a YouTube video, whatever the first source was) gets
        // every way of fetching it, but no further search.
        attempts = [...attempts.slice(0, index + 1), ...planAttempts(url, { ...opts, format: undefined, alternate: undefined })];
        run(index + 1);
      },
      (err: Error) => next(index, err)
    );
  };

  const run = (index: number): void => {
    if (closed) return;
    current = index;
    const attempt = attempts[index];
    if (attempt.kind === "ytdlp") runYtDlp(index, attempt.args);
    else if (attempt.kind === "remote") runRemote(index, attempt.source);
    else runAlternate(index, attempt.source);
  };

  const begin = (url: string): void => {
    attempts = planAttempts(url, opts);
    run(0);
  };

  // A lazily matched song resolves its URL first (YouTube Music lookup, ~0.5 s).
  if (typeof source === "string") begin(source);
  else source().then(begin, (err: Error) => buffered.fail(err));
  return buffered;
}

function describe(attempt: Attempt | undefined): string {
  if (!attempt) return "nothing";
  if (attempt.kind === "remote") return "remote download";
  if (attempt.kind === "alternate") return "another upload";
  return attempt.args.includes("--extractor-args") ? "yt-dlp fast clients" : "yt-dlp defaults";
}

/** GET an audio file as a Node stream (the data API's stored copy of a song). */
export async function fetchAudioStream(url: string, signal: AbortSignal): Promise<Readable> {
  const response = await fetch(url, { signal, headers: { "User-Agent": "BypassMusicBot" } });
  if (!response.ok || !response.body) throw new Error(`remote audio answered HTTP ${response.status}`);
  return Readable.fromWeb(response.body as import("stream/web").ReadableStream);
}
