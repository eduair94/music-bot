import { spawn as nodeSpawn } from "child_process";
import { resolve as resolvePath } from "path";

/**
 * Metadata from yt-dlp (`--dump-single-json`): YouTube playlists and searches
 * (DiscordPlayerService.listYouTubePlaylist) and the other sites yt-dlp plays
 * (services/sites). yt-dlp already streams every one of them, so it is also
 * the most durable source for what they are called and how long they last.
 */

/** Network flags every yt-dlp run of the bot shares (the stream's too: services/ytdlpStream.ts). */
export const YTDLP_NETWORK_ARGS: readonly string[] = ["--socket-timeout", "15", "--force-ipv4", "--geo-bypass", "--js-runtimes", "node"];

/**
 * How the bot's yt-dlp runs reach YouTube: signed in with the server's
 * cookies.txt when it has one, through the player clients that answer
 * fastest (services/ytdlpStream.ts FAST_PLAYER_CLIENTS). Without them YouTube
 * asks a datacenter address to "confirm you're not a bot".
 */
export interface YouTubeAccess {
  cookies: boolean;
  /** youtube player_client list; empty = yt-dlp's defaults. */
  playerClient?: string;
}

/** yt-dlp's arguments for `access`, the same for a song's audio and for what it is called. */
export function youTubeAccessArgs({ cookies, playerClient }: YouTubeAccess): string[] {
  return [
    ...(playerClient ? ["--extractor-args", `youtube:player_client=${playerClient}`] : []),
    ...(cookies ? ["--cookies", resolvePath("cookies.txt")] : [])
  ];
}

export interface YtDlpJsonOptions {
  /**
   * List a playlist's entries without opening each one (fast: one request
   * per page); a single video is described in full either way.
   */
  flat?: boolean;
  /** Most playlist entries to list. */
  limit?: number;
  /** For a YouTube video, whose details YouTube keeps from anonymous servers. */
  youtube?: YouTubeAccess;
  /** Give up after this long (default 45 s). */
  timeoutMs?: number;
  /** For tests: what starts yt-dlp. */
  spawn?: typeof nodeSpawn;
}

const DEFAULT_TIMEOUT_MS = 45_000;

/** The arguments for one metadata run (pure, for tests). */
export function ytdlpJsonArgs(url: string, options: Pick<YtDlpJsonOptions, "flat" | "limit" | "youtube"> = {}): string[] {
  return [
    ...(options.flat ? ["--flat-playlist"] : []),
    "--dump-single-json",
    "--no-warnings",
    "--ignore-errors",
    ...(options.limit ? ["--playlist-end", String(Math.max(1, Math.floor(options.limit)))] : []),
    ...YTDLP_NETWORK_ARGS,
    ...(options.youtube ? youTubeAccessArgs(options.youtube) : []),
    url
  ];
}

/** yt-dlp's own reason for a failed run: its first ERROR line, else the exit code. */
export function ytdlpErrorLine(stderr: string, code: number | null): string {
  return stderr.split("\n").find((line) => line.includes("ERROR"))?.trim() || `yt-dlp exited with code ${code}`;
}

/**
 * Run yt-dlp for `url`'s metadata. Resolves with its JSON; rejects with
 * yt-dlp's error line when it fails, prints nothing usable or takes too long.
 */
export function ytdlpJson<T = any>(url: string, options: YtDlpJsonOptions = {}): Promise<T> {
  const spawn = options.spawn ?? nodeSpawn;
  return new Promise<T>((resolve, reject) => {
    const proc = spawn("yt-dlp", ytdlpJsonArgs(url, options), { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (error: Error | null, value?: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value as T);
    };
    const timer = setTimeout(() => {
      proc.kill();
      settle(new Error(`yt-dlp took longer than ${Math.round((options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)} s`));
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    timer.unref?.();

    proc.stdout!.setEncoding("utf8");
    proc.stdout!.on("data", (chunk: string) => {
      stdout += chunk;
    });
    proc.stderr!.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", (error) => settle(error));
    proc.on("close", (code) => {
      // --ignore-errors: a playlist with a broken entry still exits 0 with its JSON.
      if (!stdout.trim()) return settle(new Error(ytdlpErrorLine(stderr, code)));
      let json: T | null;
      try {
        json = JSON.parse(stdout) as T | null;
      } catch (error) {
        return settle(new Error(`yt-dlp printed no JSON: ${(error as Error).message}`));
      }
      // It also prints "null" for a video it was refused: the reason is on stderr.
      if (json === null) return settle(new Error(ytdlpErrorLine(stderr, code)));
      settle(null, json);
    });
  });
}
