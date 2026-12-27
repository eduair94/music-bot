import { execFile } from "child_process";
import os from "os";
import { INSTANCE } from "../utils/instance";

/**
 * Keeps yt-dlp current while the bot runs. YouTube starts rejecting a build
 * within weeks (HTTP 403 on every song). Each deploy bakes the newest one into
 * the image; this refreshes it with the same script soon after a start (at
 * once when the build is old: a container can be made from an image of weeks
 * ago) and then on a timer, for one that is simply left running. The start of
 * the bot never waits for it: that kept the music of every restart waiting
 * 12 s (2026-12-27). yt-dlp runs once per song, so the next song uses the new
 * build.
 */

const HOUR_MS = 60 * 60 * 1000;
/** setInterval cannot wait longer than 24.8 days; a build that old is the problem anyway. */
const LONGEST_WAIT_MS = 7 * 24 * HOUR_MS;
/** After a start: the sessions coming back need the processor first. */
const FIRST_UPDATE_MS = 10 * 60 * 1000;
/** A build this old may already be refused. Nightlies are often some days apart. */
const OLD_BUILD_MS = 7 * 24 * HOUR_MS;
/** Between two bots of the fleet: each container builds its own copy, on the same host. */
const STAGGER_MS = 10 * 60 * 1000;
const VERSION_TIMEOUT_MS = 10_000;

/** Runs a program to its end (or `timeout` ms, then it is killed) and resolves with what it printed. */
export type Run = (file: string, args?: string[], options?: { timeout?: number }) => Promise<string>;

const runInBackground: Run = (file, args = [], options = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, options, (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim())));
    try {
      // The build takes seconds of CPU next to the audio of the songs playing.
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Already over, or not ours to change: it runs at the bot's priority.
    }
  });

/** Why a command failed, in one line: pip prints each retry first and the reason last. */
function reasonOf(error: unknown): string {
  const lines = (error instanceof Error ? error.message : String(error)).trim().split(/\r?\n/);
  return lines[lines.length - 1].trim().slice(0, 300);
}

let installed: string | null = null;

/** The yt-dlp build found by the last check (heartbeat, admin console). */
export function installedYtDlp(): string | null {
  return installed;
}

/** Whether a build (its version is its date, 2026.12.22.232701) is old, or cannot be told to be recent. */
export function isOldBuild(version: string | null, now = Date.now()): boolean {
  const [, year, month, day] = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(version ?? "") ?? [];
  return !year || now - Date.UTC(Number(year), Number(month) - 1, Number(day)) > OLD_BUILD_MS;
}

/** Ask yt-dlp which build it is; null when it cannot be run. */
export async function checkYtDlpVersion(run: Run = runInBackground): Promise<string | null> {
  installed = (await run("yt-dlp", ["--version"], { timeout: VERSION_TIMEOUT_MS }).catch(() => "")) || null;
  return installed;
}

/**
 * The wait between two updates, or null where the bot leaves yt-dlp alone:
 * outside the image (which sets YTDLP_UPDATE_HOURS), with YTDLP_UPDATE_HOURS=0,
 * and on a host that keeps the build it was given (YTDLP_SKIP_UPDATE=1).
 */
export function updateEveryMs(env: NodeJS.ProcessEnv = process.env): number | null {
  if (env.YTDLP_SKIP_UPDATE === "1") return null;
  const hours = Number(env.YTDLP_UPDATE_HOURS);
  if (!Number.isFinite(hours) || hours <= 0) return null;
  return Math.min(hours * HOUR_MS, LONGEST_WAIT_MS);
}

/**
 * Install the newest build with the image's `update-ytdlp`. Rejects when it
 * fails; the build in place stays. No time limit: pip gives up on a dead
 * network by itself, and killing it while it swaps the files would leave no
 * yt-dlp at all.
 */
export async function updateYtDlp(run: Run = runInBackground): Promise<{ before: string | null; after: string | null }> {
  const before = await checkYtDlpVersion(run);
  await run("update-ytdlp");
  return { before, after: await checkYtDlpVersion(run) };
}

/**
 * Start updating yt-dlp: at once when the build is old, soon after the start
 * in any case, then every updateEveryMs.
 * Returns what stops it, or null when there is nothing to do here.
 */
export function startYtDlpUpdates(
  { env = process.env, run = runInBackground, instance = INSTANCE }: { env?: NodeJS.ProcessEnv; run?: Run; instance?: number } = {}
): (() => void) | null {
  const every = updateEveryMs(env);
  if (every === null) return null;

  let updating = false;
  const update = async () => {
    if (updating) return;
    updating = true;
    try {
      const { before, after } = await updateYtDlp(run);
      console.log(before === after ? `[yt-dlp] ✅ Still the newest build (${after})` : `[yt-dlp] ⬆️ Updated ${before} → ${after}`);
    } catch (error) {
      console.warn(`[yt-dlp] ⚠️ Update failed, still on ${installed ?? "an unknown build"}: ${reasonOf(error)}`);
    } finally {
      updating = false;
    }
  };
  let timer: NodeJS.Timeout = setTimeout(
    () => {
      void update();
      timer = setInterval(() => void update(), every);
      timer.unref();
    },
    FIRST_UPDATE_MS + Math.max(0, instance - 1) * STAGGER_MS
  );
  timer.unref();
  void checkYtDlpVersion(run).then((version) => {
    if (isOldBuild(version)) void update();
  });
  // Clears either kind of timer.
  return () => clearTimeout(timer);
}
