import { createFFmpegStream } from "discord-player";
import { EventEmitter } from "events";
import ffmpegPath from "ffmpeg-static";
import { existsSync, writeFileSync } from "fs";
import { isAbsolute } from "path";
import { PassThrough, Writable } from "stream";
import { describe, expect, it, vi } from "vitest";
import { FAST_PLAYER_CLIENTS, fastPlayerClients, openYtDlpStream, RETRIES_IN_A_ROW, ytdlpAttempts } from "../../services/ytdlpStream";

const URL = "https://youtube.com/watch?v=abc";

/** A fake yt-dlp child process the test drives by hand. */
function fakeProc() {
  const proc = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill: () => void; killed: boolean };
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  // Like a real process: killed, it closes (and its run's temp directory goes).
  proc.kill = () => {
    if (proc.killed) return;
    proc.killed = true;
    setImmediate(() => proc.emit("close", null));
  };
  return proc;
}

function finish(proc: ReturnType<typeof fakeProc>, code: number, stderr = "") {
  if (stderr) proc.stderr.write(stderr);
  proc.stdout.end();
  setImmediate(() => proc.emit("close", code));
}

function collect(stream: PassThrough): Promise<{ data: string; error: Error | null }> {
  return new Promise((resolve) => {
    let data = "";
    stream.on("data", (c: Buffer) => (data += c.toString()));
    stream.on("end", () => resolve({ data, error: null }));
    stream.on("error", (error) => resolve({ data, error }));
  });
}

/** The start of an endless 48 kHz stereo WAV: audio FFmpeg accepts for as long as it is fed. */
function wavHeader(): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(0xffffffff, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48000, 24);
  header.writeUInt32LE(48000 * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(0xffffffff, 40);
  return header;
}

const hasFfmpeg = Boolean(ffmpegPath && existsSync(ffmpegPath));

function setup() {
  const procs: ReturnType<typeof fakeProc>[] = [];
  const calls: string[][] = [];
  const spawn = vi.fn((_cmd: string, args: string[]) => {
    calls.push(args);
    const p = fakeProc();
    procs.push(p);
    return p;
  });
  return { procs, calls, spawn: spawn as never };
}

describe("ytdlp attempts", () => {
  it("tries the fast client set first, then yt-dlp's defaults", () => {
    const [fast, plain] = ytdlpAttempts(URL, true, FAST_PLAYER_CLIENTS);
    expect(fast).toContain("youtube:player_client=default,-tv_samsung");
    expect(plain).not.toContain("--extractor-args");
    expect(fast).toContain("--cookies");
    // yt-dlp runs in a temp directory of its own: the cookie file is named by its full path.
    expect(isAbsolute(fast[fast.indexOf("--cookies") + 1])).toBe(true);
    expect(fast.at(-1)).toBe(URL);
  });

  it("uses only the defaults when the client set is empty", () => {
    expect(ytdlpAttempts(URL, false, "")).toHaveLength(1);
    expect(fastPlayerClients({ YTDLP_PLAYER_CLIENT: "" })).toBe("");
    expect(fastPlayerClients({})).toBe(FAST_PLAYER_CLIENTS);
  });
});

describe("openYtDlpStream", () => {
  it("streams the first attempt's audio", async () => {
    const { procs, calls, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    procs[0].stdout.write("audio");
    finish(procs[0], 0);
    expect(await result).toEqual({ data: "audio", error: null });
    expect(calls).toHaveLength(1);
  });

  // HLS downloads leave "--Frag<n>" files in yt-dlp's working directory when killed mid-song.
  it("runs each yt-dlp in a directory of its own, removed when it ends", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    const result = collect(out);
    const cwd = ((spawn as unknown as { mock: { calls: [string, string[], { cwd: string }][] } }).mock.calls[0][2]).cwd;
    expect(cwd).toContain("bypass-ytdlp-");
    expect(existsSync(cwd)).toBe(true);
    writeFileSync(`${cwd}/--Frag1`, "fragment");
    procs[0].stdout.write("audio");
    finish(procs[0], 0);
    await result;
    await new Promise((resolve) => setImmediate(resolve));
    expect(existsSync(cwd)).toBe(false);
  });

  it("falls back to the defaults when the fast clients fail before any audio", async () => {
    const { procs, calls, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: Requested format is not available");
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain("--extractor-args");
    procs[1].stdout.write("audio");
    finish(procs[1], 0);
    expect(await result).toEqual({ data: "audio", error: null });
  });

  it("errors (no retry) when a run fails after audio started", async () => {
    const { procs, calls, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    procs[0].stdout.write("part");
    finish(procs[0], 1, "ERROR: HTTP Error 403: Forbidden");
    const { error } = await result;
    expect(error?.message).toContain("403");
    expect(calls).toHaveLength(1);
  });

  describe("a download that loses its connection", () => {
    const lost = (n: number) => `[download] Got error: HTTPSConnectionPool(host='rr4.googlevideo.com', port=443): Read timed out.. Retrying (${n}/100)...\n`;
    const settle = () => new Promise((r) => setTimeout(r, 2));

    it("goes on for as long as each new connection gives audio (prod 12-22: every song past 66 min broke off at the 4th)", async () => {
      const { procs, spawn } = setup();
      const result = collect(openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn));
      for (let n = 1; n <= RETRIES_IN_A_ROW * 3; n++) {
        procs[0].stdout.write("a");
        await settle();
        procs[0].stderr.write(lost(n));
        await settle();
      }
      expect(procs[0].killed).toBe(false);
      finish(procs[0], 0);
      expect(await result).toEqual({ data: "a".repeat(RETRIES_IN_A_ROW * 3), error: null });
    });

    it("is given up after RETRIES_IN_A_ROW losses without audio in between, also when lines arrive in pieces", async () => {
      const { procs, spawn } = setup();
      const result = collect(openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn));
      procs[0].stdout.write("a");
      await settle();
      const lines = Array.from({ length: RETRIES_IN_A_ROW }, (_, i) => lost(i + 1)).join("");
      procs[0].stderr.write(lines.slice(0, 50));
      procs[0].stderr.write(lines.slice(50));
      await settle();
      expect(procs[0].killed).toBe(false);
      procs[0].stderr.write(lost(RETRIES_IN_A_ROW + 1));
      const { data, error } = await result;
      expect(data).toBe("a");
      expect(error?.message).toMatch(/^ERROR: .*Read timed out.*Giving up after 3 retries$/);
      expect(procs[0].killed).toBe(true);
    });

    it("moves on to the next way of fetching the song when it never gave audio", async () => {
      const { procs, calls, spawn } = setup();
      const result = collect(openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn));
      for (let n = 1; n <= RETRIES_IN_A_ROW + 1; n++) procs[0].stderr.write(lost(n));
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      procs[1].stdout.write("audio");
      finish(procs[1], 0);
      expect(await result).toEqual({ data: "audio", error: null });
    });
  });

  it("treats a clean exit with no audio as a failure and retries with the defaults", async () => {
    // A "ytsearch1:" query with no hits exits 0 and writes nothing: the song
    // must not "finish" in 200 ms without a word to the listener.
    const { procs, calls, spawn } = setup();
    const out = openYtDlpStream("ytsearch1:Artist - Song audio", { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    finish(procs[0], 0);
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toHaveLength(2);
    procs[1].stdout.write("audio");
    finish(procs[1], 0);
    expect(await result).toEqual({ data: "audio", error: null });
  });

  it("errors when no attempt produced any audio, even with exit code 0", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream("ytsearch1:Artist - Song audio", { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    finish(procs[0], 0);
    await new Promise((r) => setTimeout(r, 5));
    finish(procs[1], 0);
    expect((await result).error?.message).toMatch(/without any audio/i);
  });

  it("errors when every attempt fails", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, spawn);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: one");
    await new Promise((r) => setTimeout(r, 5));
    finish(procs[1], 1, "ERROR: two");
    expect((await result).error?.message).toContain("two");
  });

  it("errors instead of hanging when the fallback run cannot even start", async () => {
    const { procs, spawn } = setup();
    let calls = 0;
    const flaky = vi.fn((cmd: string, args: string[]) => {
      if (++calls === 2) throw new Error("spawn EMFILE");
      return (spawn as any)(cmd, args);
    });
    const out = openYtDlpStream(URL, { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 }, flaky as never);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: fast clients refused");
    expect((await result).error?.message).toContain("EMFILE");
  });

  it("resolves a lazy source before starting yt-dlp", async () => {
    const { procs, calls, spawn } = setup();
    const out = openYtDlpStream(async () => "https://www.youtube.com/watch?v=matched", { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    const result = collect(out);
    await new Promise((r) => setImmediate(r));
    expect(calls[0].at(-1)).toBe("https://www.youtube.com/watch?v=matched");
    procs[0].stdout.write("audio");
    finish(procs[0], 0);
    expect(await result).toEqual({ data: "audio", error: null });
  });

  it("errors when a lazy source fails", async () => {
    const { calls, spawn } = setup();
    const out = openYtDlpStream(() => Promise.reject(new Error("lookup failed")), { cookies: false, highWaterMark: 1024 }, spawn);
    expect((await collect(out)).error?.message).toBe("lookup failed");
    expect(calls).toHaveLength(0);
  });

  it("kills yt-dlp when the stream is destroyed", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    out.destroy();
    await new Promise((r) => setImmediate(r));
    expect(procs[0].killed).toBe(true);
  });

  // discord-player pipes the stream into FFmpeg and never destroys it. On a
  // skip, stop, seek or filter change FFmpeg goes away, and a long song would
  // keep downloading into a buffer nobody reads until yt-dlp blocks on it.
  it("stops downloading when its reader closes", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    const reader = new PassThrough();
    out.pipe(reader);
    procs[0].stdout.write("audio");
    await new Promise((r) => setTimeout(r, 5));
    expect(procs[0].killed).toBe(false);

    reader.destroy();
    await new Promise((r) => setTimeout(r, 5));

    expect(out.destroyed).toBe(true);
    expect(procs[0].killed).toBe(true);
  });

  it("stops downloading when the reader's process exits without a close event", async () => {
    // What discord-player's FFmpeg stream does: it never emits "close".
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    const ffmpeg = Object.assign(new Writable({ emitClose: false, write: () => undefined }), { process: new EventEmitter() });
    out.pipe(ffmpeg);
    procs[0].stdout.write("audio");
    await new Promise((r) => setTimeout(r, 5));
    expect(procs[0].killed).toBe(false);

    ffmpeg.destroy();
    ffmpeg.process.emit("exit", null, "SIGKILL");
    await new Promise((r) => setTimeout(r, 5));

    expect(out.destroyed).toBe(true);
    expect(procs[0].killed).toBe(true);
  });

  it.skipIf(!hasFfmpeg)("stops downloading when discord-player tears its FFmpeg down mid-song", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 64 * 1024 }, spawn);
    // The player's own call. Nobody reads the transcoder here, so FFmpeg
    // blocks and the buffer fills: a song playing in real time.
    const transcoder = createFFmpegStream(out, { fmt: "s16le", seek: 0 });
    procs[0].stdout.write(wavHeader());
    for (let i = 0; i < 64; i++) procs[0].stdout.write(Buffer.alloc(64 * 1024));
    await new Promise((r) => setTimeout(r, 500));
    expect(out.destroyed).toBe(false);
    expect(procs[0].killed).toBe(false);

    transcoder.destroy();

    await vi.waitFor(() => expect(out.destroyed).toBe(true), { timeout: 5000 });
    expect(procs[0].killed).toBe(true);
  }, 20_000);

  // discord-player answers an error on the download by stopping FFmpeg without
  // telling the player, which then waits forever for a song that had not
  // started. The reader has to get the error itself.
  it("hands a failed download's error to its reader", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    out.on("error", () => undefined);
    const errors: Error[] = [];
    const reader = new Writable({ write: (_chunk, _encoding, done) => done() });
    reader.on("error", (error) => errors.push(error));
    out.pipe(reader);

    finish(procs[0], 1, "ERROR: [youtube] abc: Video unavailable");
    await vi.waitFor(() => expect(errors).toHaveLength(1));

    expect(errors[0].message).toContain("Video unavailable");
    expect(reader.destroyed).toBe(true);
  });

  it("passes on a failure that came before its reader was attached", async () => {
    const { spawn } = setup();
    const out = openYtDlpStream(() => Promise.reject(new Error("lookup failed")), { cookies: false, highWaterMark: 1024 }, spawn);
    out.on("error", () => undefined);
    await new Promise((r) => setTimeout(r, 5));
    const errors: Error[] = [];
    const reader = new Writable({ write: (_chunk, _encoding, done) => done() });
    reader.on("error", (error) => errors.push(error));

    out.pipe(reader);
    await vi.waitFor(() => expect(errors).toHaveLength(1));

    expect(errors[0].message).toBe("lookup failed");
  });

  it.skipIf(!hasFfmpeg)("makes discord-player's FFmpeg stream report a failed download", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 64 * 1024 }, spawn);
    // The player listens for errors here; an error on the download alone it swallows.
    const transcoder = createFFmpegStream(out, { fmt: "s16le", seek: 0 });
    const errors: Error[] = [];
    transcoder.on("error", (error: Error) => errors.push(error));

    finish(procs[0], 1, "ERROR: [youtube] abc: Video unavailable");
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });

    expect(errors[0].message).toContain("Video unavailable");
    expect(transcoder.destroyed).toBe(true);
  }, 20_000);

  it("still hands FFmpeg the whole song", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    const errors: Error[] = [];
    out.on("error", (error) => errors.push(error));
    const ffmpeg = new PassThrough();
    const received = collect(ffmpeg);
    out.pipe(ffmpeg);

    procs[0].stdout.write("au");
    procs[0].stdout.write("dio");
    finish(procs[0], 0);

    expect(await received).toEqual({ data: "audio", error: null });
    await new Promise((r) => setTimeout(r, 5));
    expect(errors).toEqual([]);
  });
});
