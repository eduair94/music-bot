import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { isAbsolute } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ytdlpJson, ytdlpJsonArgs } from "../../services/ytdlpJson";

/** A yt-dlp that prints this and exits. */
function fakeYtDlp(stdout: string, stderr: string, code: number) {
  return vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    setImmediate(() => {
      proc.stdout.end(stdout);
      proc.stderr.end(stderr);
      setImmediate(() => proc.emit("close", code));
    });
    return proc;
  }) as any;
}

describe("ytdlpJson", () => {
  it("rejects with YouTube's reason when yt-dlp prints null for a refused video", async () => {
    // What yt-dlp 2026.12 does with --dump-single-json --ignore-errors (box83, 2026-12-25).
    const spawn = fakeYtDlp("null\n", "ERROR: [youtube] abc: This video is unavailable\n", 1);

    await expect(ytdlpJson("https://www.youtube.com/watch?v=abc", { spawn })).rejects.toThrow("This video is unavailable");
  });

  it("resolves with the JSON of a list that has a broken entry", async () => {
    const spawn = fakeYtDlp('{"title":"Mix","entries":[null]}', "ERROR: one entry failed\n", 1);

    await expect(ytdlpJson("https://www.youtube.com/playlist?list=PL1", { spawn })).resolves.toEqual({ title: "Mix", entries: [null] });
  });
});

describe("ytdlpJsonArgs", () => {
  it("signs in to YouTube only when asked to", () => {
    const url = "https://www.youtube.com/watch?v=abc";
    expect(ytdlpJsonArgs(url)).not.toContain("--cookies");

    const args = ytdlpJsonArgs(url, { youtube: { cookies: true, playerClient: "default,-tv_samsung" } });
    expect(isAbsolute(args[args.indexOf("--cookies") + 1])).toBe(true);
    expect(args[args.indexOf("--extractor-args") + 1]).toBe("youtube:player_client=default,-tv_samsung");
    expect(args.at(-1)).toBe(url);
  });
});
