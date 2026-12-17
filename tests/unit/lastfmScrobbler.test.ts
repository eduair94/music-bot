import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LastfmError, type LastfmTrack, type ScrobbleEntry } from "../../shared/lastfmServer";
import { ListenBrainzError } from "../../services/lastfm/listenbrainz";
import { Scrobbler, type ScrobblerDeps } from "../../services/lastfm/scrobbler";

const START = Date.UTC(2026, 11, 15, 12, 0, 0);

function setup(overrides: Partial<ScrobblerDeps> = {}) {
  const nowPlaying: Array<{ sk: string; track: LastfmTrack }> = [];
  const scrobbles: Array<{ sk: string; entries: ScrobbleEntry[] }> = [];
  const invalid: Array<[string, string]> = [];
  const errors: Array<{ error: unknown; what: string }> = [];
  const deps: ScrobblerDeps = {
    sessions: async (ids) => new Map(ids.filter((id) => id !== "unlinked").map((id) => [id, `sk-${id}`])),
    nowPlaying: async (sk, track) => {
      nowPlaying.push({ sk, track });
    },
    scrobble: async (sk, entries) => {
      scrobbles.push({ sk, entries: [...entries] });
      return { accepted: entries.length, ignored: 0 };
    },
    onSessionInvalid: async (userId, sessionKey) => {
      invalid.push([userId, sessionKey]);
    },
    onError: (error, what) => errors.push({ error, what }),
    now: () => Date.now(),
    flushDelayMs: 1_000,
    retryDelayMs: 30_000,
    ...overrides
  };
  return { scrobbler: new Scrobbler(deps), nowPlaying, scrobbles, invalid, errors };
}

const SONG = { title: "Daft Punk - One More Time (Official Video)", author: "Daft Punk", durationMs: 320_000 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

describe("Scrobbler", () => {
  it("sends now playing to linked listeners and scrobbles once half the song played", async () => {
    const { scrobbler, nowPlaying, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a", "b", "unlinked"]) });
    expect(nowPlaying.map((n) => n.sk).sort()).toEqual(["sk-a", "sk-b"]);
    expect(nowPlaying[0].track).toEqual({ artist: "Daft Punk", track: "One More Time", durationSec: 320 });

    vi.setSystemTime(START + 170_000);
    await scrobbler.trackEnded("g1", { playedMs: 170_000, listeners: new Set(["a", "b"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles).toEqual([
      { sk: "sk-a", entries: [{ artist: "Daft Punk", track: "One More Time", durationSec: 320, timestamp: START / 1000 }] },
      { sk: "sk-b", entries: [{ artist: "Daft Punk", track: "One More Time", durationSec: 320, timestamp: START / 1000 }] }
    ]);
  });

  it("scrobbles nothing for a song cut before the threshold, a short song or a live stream", async () => {
    const { scrobbler, scrobbles, nowPlaying } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 100_000, listeners: new Set(["a"]) });
    await scrobbler.trackStarted("g1", { song: { ...SONG, durationMs: 25_000 }, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 25_000, listeners: new Set(["a"]) });
    await scrobbler.trackStarted("g1", { song: { ...SONG, durationMs: 0 }, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 900_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scrobbles).toEqual([]);
    // Now playing goes out for the two songs with a length, not for the stream.
    expect(nowPlaying).toHaveLength(2);
  });

  it("credits only who heard the song through: there at the start and at the end", async () => {
    const { scrobbler, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a", "left"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a", "joinedLate"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles.map((s) => s.sk)).toEqual(["sk-a"]);
  });

  it("credits those at the start when the end can't be seen (bot pulled out of voice)", async () => {
    const { scrobbler, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a", "b"]) });
    await scrobbler.trackEnded("g1", { playedMs: 200_000, listeners: null });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles.map((s) => s.sk)).toEqual(["sk-a", "sk-b"]);
  });

  it("leaves out an excluded listener and marks songs nobody picked", async () => {
    const { scrobbler, scrobbles, nowPlaying } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a", "followed"]), exclude: "followed", chosenByUser: false });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a", "followed"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(nowPlaying.map((n) => n.sk)).toEqual(["sk-a"]);
    expect(scrobbles).toHaveLength(1);
    expect(scrobbles[0].entries[0].chosenByUser).toBe(false);
  });

  it("counts the part a restart already played", async () => {
    const { scrobbler, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]), alreadyPlayedMs: 120_000 });
    await scrobbler.trackEnded("g1", { playedMs: 50_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles).toHaveLength(1);
    expect(scrobbles[0].entries[0].timestamp).toBe((START - 120_000) / 1000);
  });

  it("batches a listener's songs that are waiting into one request", async () => {
    const { scrobbler, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await scrobbler.trackStarted("g2", { song: { ...SONG, title: "Daft Punk - Aerodynamic" }, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g2", { playedMs: 320_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles).toHaveLength(1);
    expect(scrobbles[0].entries.map((e) => e.track)).toEqual(["One More Time", "Aerodynamic"]);
  });

  it("retries once after a server error, then drops the batch and reports it", async () => {
    const scrobble = vi.fn(async () => {
      throw new LastfmError("Last.fm track.scrobble: HTTP 503", 503);
    });
    const { scrobbler, errors } = setup({ scrobble });
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobble).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(scrobble).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(scrobble).toHaveBeenCalledTimes(2);
  });

  it("drops a batch Last.fm refuses (4xx) at once, with an error event", async () => {
    const scrobble = vi.fn(async () => {
      throw new LastfmError("Last.fm track.scrobble: 6 Invalid parameters", 400, 6);
    });
    const { scrobbler, errors } = setup({ scrobble });
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(scrobble).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(errors[0].what).toBe("scrobble");
  });

  it("marks the link broken when Last.fm refuses the session key, without an error event", async () => {
    const invalidSession = new LastfmError("Last.fm: 9 Invalid session key", 403, 9);
    const { scrobbler, invalid, errors } = setup({
      nowPlaying: async () => {
        throw invalidSession;
      },
      scrobble: async () => {
        throw invalidSession;
      }
    });
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(60_000);
    // With the key Last.fm refused, so a key linked since is not marked broken.
    expect(invalid).toEqual([
      ["a", "sk-a"],
      ["a", "sk-a"]
    ]);
    expect(errors).toEqual([]);
  });

  it("reads ListenBrainz errors the same way: 401 marks the link broken, 429 is retried once", async () => {
    let calls = 0;
    const { scrobbler, invalid, errors } = setup({
      nowPlaying: async () => {
        throw new ListenBrainzError("ListenBrainz submit-listens: HTTP 401", 401);
      },
      scrobble: async () => {
        calls += 1;
        throw new ListenBrainzError("ListenBrainz submit-listens: HTTP 429", 429);
      }
    });
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
    expect(invalid).toEqual([["a", "sk-a"]]);
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(2);
    expect(errors.map((e) => e.what)).toEqual(["scrobble"]);
  });

  it("sends at most maxBatch entries per call", async () => {
    const { scrobbler, scrobbles } = setup({ maxBatch: 2 });
    for (let i = 0; i < 3; i++) {
      await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) });
      await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    }
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scrobbles.map((s) => s.entries.length)).toEqual([2, 1]);
  });

  it("ignores the end of a song other than the open one", async () => {
    const { scrobbler, scrobbles } = setup();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]), trackId: "t2" });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]), trackId: "t1" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles).toEqual([]);

    vi.setSystemTime(START + 200_000);
    await scrobbler.trackEnded("g1", { playedMs: 200_000, listeners: new Set(["a"]), trackId: "t2" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scrobbles).toHaveLength(1);
  });

  it("does nothing for a song it never saw start, or when nobody is linked", async () => {
    const sessions = vi.fn(async () => new Map<string, string>());
    const { scrobbler, scrobbles, nowPlaying } = setup({ sessions });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) });
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set() });
    expect(sessions).not.toHaveBeenCalled();
    await scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["x"]) });
    await scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["x"]) });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scrobbles).toEqual([]);
    expect(nowPlaying).toEqual([]);
  });

  it("never throws into the player when the database is down", async () => {
    const { scrobbler, errors } = setup({
      sessions: async () => {
        throw new Error("buffering timed out");
      }
    });
    await expect(scrobbler.trackStarted("g1", { song: SONG, listeners: new Set(["a"]) })).resolves.toBeUndefined();
    await expect(scrobbler.trackEnded("g1", { playedMs: 320_000, listeners: new Set(["a"]) })).resolves.toBeUndefined();
    expect(errors.map((e) => e.what)).toEqual(["sessions", "sessions"]);
  });
});
