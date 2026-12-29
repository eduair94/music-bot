import { EventEmitter } from "events";
import { PassThrough, Readable } from "stream";
import { describe, expect, it, vi } from "vitest";
import { FAST_PLAYER_CLIENTS, isVideoUnplayable, openYtDlpStream, planAttempts, YOUTUBE_AUDIO_FORMAT } from "../../services/ytdlpStream";
import { downloadUrlOf, remoteFailure, remoteQuery } from "../../services/youtubeRemote";

const URL = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
const OTHER = "https://www.youtube.com/watch?v=bbbbbbbbbbb";
const AGE = "ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm your age. This video may be inappropriate for some users.";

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

const tick = () => new Promise((r) => setTimeout(r, 5));
const base = { cookies: false, playerClient: FAST_PLAYER_CLIENTS, highWaterMark: 1024 };

describe("planAttempts", () => {
  it("orders fast yt-dlp, remote, yt-dlp defaults, another upload", () => {
    const plan = planAttempts(URL, { ...base, remote: async () => "", alternate: async () => null });
    expect(plan.map((a) => a.kind)).toEqual(["ytdlp", "remote", "ytdlp", "alternate"]);
    expect(plan[0].kind === "ytdlp" && plan[0].args).toContain("--extractor-args");
    expect(plan[2].kind === "ytdlp" && plan[2].args).not.toContain("--extractor-args");
  });

  it("keeps the old two runs when nothing else is given", () => {
    expect(planAttempts(URL, base).map((a) => a.kind)).toEqual(["ytdlp", "ytdlp"]);
  });
});

describe("isVideoUnplayable", () => {
  it("knows the failures no other fetch can fix", () => {
    expect(isVideoUnplayable(AGE)).toBe(true);
    expect(isVideoUnplayable("ERROR: [youtube] x: Private video. Sign in if you've been granted access")).toBe(true);
    expect(isVideoUnplayable("ERROR: [youtube] x: Video unavailable")).toBe(true);
    expect(isVideoUnplayable("remote download failed — AGE_RESTRICTED: needs sign-in")).toBe(true);
    expect(isVideoUnplayable("ERROR: [youtube] x: Sign in to confirm you're not a bot")).toBe(false);
    expect(isVideoUnplayable("ERROR: unable to download video data: HTTP Error 403: Forbidden")).toBe(false);
  });
});

describe("openYtDlpStream fallbacks", () => {
  it("plays the remote copy when the fast run fails", async () => {
    const { procs, calls, spawn } = setup();
    const remote = vi.fn(async () => "https://files.example/aaaaaaaaaaa_best.m4a");
    const fetchAudio = vi.fn(async () => Readable.from([Buffer.from("remote-audio")]));
    const out = openYtDlpStream(URL, { ...base, remote }, spawn, fetchAudio);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm you're not a bot");
    expect(await result).toEqual({ data: "remote-audio", error: null });
    expect(remote).toHaveBeenCalledWith(URL);
    expect(fetchAudio.mock.calls[0][0]).toBe("https://files.example/aaaaaaaaaaa_best.m4a");
    expect(calls).toHaveLength(1);
  });

  it("reports a bot check, and nothing for a refused video", async () => {
    for (const [message, times] of [["Sign in to confirm you’re not a bot", 1], [AGE, 0]] as const) {
      const { procs, spawn } = setup();
      const onBotCheck = vi.fn();
      const result = collect(openYtDlpStream(URL, { ...base, remote: async () => "https://files.example/a.m4a", onBotCheck }, spawn, async () => Readable.from([Buffer.from("a")])));
      finish(procs[0], 1, `ERROR: [youtube] aaaaaaaaaaa: ${message}`);
      expect((await result).data).toBe("a");
      expect(onBotCheck).toHaveBeenCalledTimes(times);
    }
  });

  it("tells how the song was got and why the first way failed", async () => {
    const remote = async () => "https://files.example/a.m4a";
    const fetchAudio = async () => Readable.from([Buffer.from("a"), Buffer.from("b")]);
    for (const [message, why] of [["Sign in to confirm you’re not a bot", "botCheck"], [AGE, "refused"], ["HTTP Error 403: Forbidden", "other"]] as const) {
      const { procs, spawn } = setup();
      const onFirstAudio = vi.fn();
      const result = collect(openYtDlpStream(URL, { ...base, remote, onFirstAudio }, spawn, fetchAudio));
      finish(procs[0], 1, `ERROR: [youtube] aaaaaaaaaaa: ${message}`);
      await result;
      expect(onFirstAudio.mock.calls).toEqual([[{ ms: expect.any(Number), by: "remote", why }]]);
    }

    const { procs, spawn } = setup();
    const onFirstAudio = vi.fn();
    const result = collect(openYtDlpStream(URL, { ...base, remote, onFirstAudio }, spawn, fetchAudio));
    procs[0].stdout.write("fast");
    finish(procs[0], 0);
    await result;
    expect(onFirstAudio.mock.calls).toEqual([[{ ms: expect.any(Number), by: "fast" }]]);
  });

  it("goes on to yt-dlp's defaults when the remote fails too", async () => {
    const { procs, calls, spawn } = setup();
    const remote = vi.fn(async () => {
      throw new Error("remote download failed — HTTP 502");
    });
    const out = openYtDlpStream(URL, { ...base, remote }, spawn);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: HTTP Error 403: Forbidden");
    await tick();
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain("--extractor-args");
    procs[1].stdout.write("audio");
    finish(procs[1], 0);
    expect(await result).toEqual({ data: "audio", error: null });
  });

  it("plays an age-restricted video through the data API, without another local run", async () => {
    const { procs, calls, spawn } = setup();
    const remote = vi.fn(async () => "https://files.example/aaaaaaaaaaa_best.m4a");
    const alternate = vi.fn(async () => OTHER);
    const fetchAudio = vi.fn(async () => Readable.from([Buffer.from("signed-in-audio")]));
    const out = openYtDlpStream(URL, { ...base, remote, alternate }, spawn, fetchAudio);
    const result = collect(out);
    finish(procs[0], 1, AGE);
    expect(await result).toEqual({ data: "signed-in-audio", error: null });
    expect(remote).toHaveBeenCalledWith(URL);
    expect(alternate).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("goes to another upload when the data API cannot play it either", async () => {
    const { procs, calls, spawn } = setup();
    const remote = vi.fn(async (source: string) => {
      if (source === URL) throw new Error("remote download failed — AGE_RESTRICTED: The YouTube video is age-restricted");
      return "https://files.example/other.m4a";
    });
    const alternate = vi.fn(async () => OTHER);
    const out = openYtDlpStream(URL, { ...base, remote, alternate }, spawn);
    const result = collect(out);
    finish(procs[0], 1, AGE);
    await tick();
    expect(alternate).toHaveBeenCalledWith(URL);
    expect(calls).toHaveLength(2);
    expect(calls[1].at(-1)).toBe(OTHER);
    expect(calls[1]).toContain("--extractor-args");
    procs[1].stdout.write("other-upload");
    finish(procs[1], 0);
    expect(await result).toEqual({ data: "other-upload", error: null });
  });

  it("asks YouTube's formats of the other upload, not those of the service the song came from", async () => {
    const { procs, calls, spawn } = setup();
    const song = "https://soundcloud.com/edsheeran/shape-of-you";
    const remote = vi.fn(async (source: string) => {
      if (source === song) throw new Error("the data API has no SoundCloud");
      return "https://files.example/other.m4a";
    });
    const fetchAudio = vi.fn(async () => Readable.from([Buffer.from("remote")]));
    const out = openYtDlpStream(song, { ...base, format: "bestaudio[format_id!*=preview]", remote, alternate: async () => OTHER }, spawn, fetchAudio);
    const result = collect(out);
    finish(procs[0], 1, "ERROR: [soundcloud] 1: This video is DRM protected");
    await tick();
    const formatOf = (args: string[]) => args[args.indexOf("--format") + 1];
    expect(formatOf(calls[0])).toBe("bestaudio[format_id!*=preview]");
    expect(formatOf(calls[1])).toBe(YOUTUBE_AUDIO_FORMAT);
    // YouTube blocks this server: the data API plays the other upload.
    finish(procs[1], 1, "ERROR: [youtube] bbbbbbbbbbb: Sign in to confirm you're not a bot");
    expect(await result).toEqual({ data: "remote", error: null });
    expect(remote).toHaveBeenLastCalledWith(OTHER);
  });

  it("does not search a third upload when the other one fails as well", async () => {
    const { procs, calls, spawn } = setup();
    const alternate = vi.fn(async () => OTHER);
    const out = openYtDlpStream(URL, { ...base, alternate }, spawn);
    const result = collect(out);
    finish(procs[0], 1, AGE);
    await tick();
    finish(procs[1], 1, "ERROR: [youtube] bbbbbbbbbbb: Video unavailable");
    const { error } = await result;
    expect(alternate).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    // The listener hears why the song they asked for failed.
    expect(error?.message).toContain("confirm your age");
  });

  it("reports the original failure when there is no other upload", async () => {
    const { procs, spawn } = setup();
    const out = openYtDlpStream(URL, { ...base, alternate: async () => null }, spawn);
    const result = collect(out);
    finish(procs[0], 1, AGE);
    const { error } = await result;
    expect(error?.message).toContain("confirm your age");
  });

  it("aborts the remote download when the listener leaves", async () => {
    const { procs, spawn } = setup();
    const body = new PassThrough();
    let signal: AbortSignal | null = null;
    const fetchAudio = vi.fn(async (_url: string, s: AbortSignal) => {
      signal = s;
      return body;
    });
    const out = openYtDlpStream(URL, { ...base, remote: async () => "https://files.example/a.m4a" }, spawn, fetchAudio);
    out.on("data", () => undefined);
    finish(procs[0], 1, "ERROR: HTTP Error 403: Forbidden");
    await tick();
    body.write("some");
    await tick();
    out.destroy();
    await tick();
    expect(signal!.aborted).toBe(true);
    expect(body.destroyed).toBe(true);
  });
});

describe("youtubeRemote helpers", () => {
  it("sends the search text, not yt-dlp's prefix", () => {
    expect(remoteQuery("ytsearch1:Artist - Song audio")).toBe("Artist - Song audio");
    expect(remoteQuery(URL)).toBe(URL);
  });

  it("reads the stored file's address", () => {
    expect(downloadUrlOf({ youtube: { download: { url: "https://youtube-db.example/audio/x_best.m4a" } } })).toBe("https://youtube-db.example/audio/x_best.m4a");
    expect(downloadUrlOf({ youtube: { download: [{ url: "https://a/b.m4a" }] } })).toBe("https://a/b.m4a");
    expect(downloadUrlOf({ youtube: { download: { url: "file:///etc/passwd" } } })).toBeNull();
    expect(downloadUrlOf(null)).toBeNull();
  });

  it("names the API's failure", () => {
    expect(remoteFailure({ code: "AGE_RESTRICTED", message: "needs sign-in" }, 422)).toContain("AGE_RESTRICTED");
    expect(remoteFailure("oops", 502)).toContain("502");
  });
});
