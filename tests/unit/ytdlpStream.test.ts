import { EventEmitter } from "events";
import { PassThrough } from "stream";
import { describe, expect, it, vi } from "vitest";
import { FAST_PLAYER_CLIENTS, fastPlayerClients, openYtDlpStream, ytdlpAttempts } from "../../services/ytdlpStream";

const URL = "https://youtube.com/watch?v=abc";

/** A fake yt-dlp child process the test drives by hand. */
function fakeProc() {
  const proc = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill: () => void; killed: boolean };
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.kill = () => {
    proc.killed = true;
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

  it("kills yt-dlp when the player drops the stream (skip/stop)", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { cookies: false, playerClient: "", highWaterMark: 1024 }, spawn);
    out.destroy();
    await new Promise((r) => setImmediate(r));
    expect(procs[0].killed).toBe(true);
  });
});
