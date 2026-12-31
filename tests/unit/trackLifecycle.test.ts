import { EventEmitter } from "events";
import { Readable } from "stream";
import { QueueRepeatMode, StreamDispatcher, StreamType, type CreateStreamOps } from "discord-player";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What a song start touches besides the counters under test.
vi.mock("../../services/growth/acquisition", async (original) => ({
  ...(await original<typeof import("../../services/growth/acquisition")>()),
  onFirstPlay: vi.fn(async () => undefined)
}));
vi.mock("../../services/growth/nudge", async (original) => ({
  ...(await original<typeof import("../../services/growth/nudge")>()),
  endSession: vi.fn()
}));
vi.mock("../../services/tips/tips", async (original) => ({
  ...(await original<typeof import("../../services/tips/tips")>()),
  maybeTip: vi.fn(async () => undefined)
}));

import { PlayHistory } from "../../models/PlayHistory";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { GuildSettingsService } from "../../services/guildSettings";
import { PlayHistoryService } from "../../services/playHistory";
import { takeSession } from "../../services/session/log";
import { TelemetryService } from "../../services/telemetry";

const events = new EventEmitter();
const service = DiscordPlayerService.getInstance() as any;
service.player = { events };
service.setupEventListeners();

const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
const songPlayed = vi.spyOn(GuildSettingsService.getInstance(), "incrementSongPlayed").mockResolvedValue(undefined);
const playtime = vi.spyOn(GuildSettingsService.getInstance(), "addPlaytime").mockResolvedValue(undefined);

const song = () =>
  ({ title: "Song", author: "Artist", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa", source: "youtube", durationMS: 240_000, duration: "4:00", requestedBy: { id: "user-1" } }) as any;

describe("the PCM filters before Opus encoding", () => {
  it.each([100, 50])("keeps plain audio unchanged apart from volume at %i%%", async (volume) => {
    // discord-player 7.2 starts with empty EQ bands and no compressor or reverb presets.
    const dispatcherConfig: CreateStreamOps = {
      data: song(), eq: [], volume, sampleRate: 48_000,
      disableCompressor: true, disableReverb: true, disableSeeker: true,
      seeker: { seekTarget: null, totalDuration: 240_000 }
    };
    const ready = vi.fn();
    const connection = Object.assign(new EventEmitter(), { subscribe: vi.fn() });
    // Sustain the signal long enough for a stray compressor to change the gain.
    const samples = Array.from({ length: 120 }, () => [24000, -18000, 16000, -8000]).flat();
    const input = Buffer.from(new Int16Array(samples).buffer);
    const output: Buffer[] = [];
    const queue = {
      canIntercept: () => false,
      // Inspect the real DSP output. No audio goes to Discord.
      onAfterCreateStream: async (stream: Readable) => {
        for await (const chunk of stream) output.push(chunk);
        return { stream: Readable.from([]), type: StreamType.Opus };
      }
    };
    const dispatcher = new StreamDispatcher(connection as never, {} as never, queue as never);
    events.emit("willPlayTrack", queue, dispatcherConfig.data, { dispatcherConfig }, ready);
    await dispatcher.createStream(Readable.from([input]), dispatcherConfig);

    const expected = new Int16Array(samples.map(n => n * volume / 100));
    expect(Buffer.concat(output)).toEqual(Buffer.from(expected.buffer));
    expect(dispatcherConfig.disableEqualizer).toBe(true);
    expect(ready).toHaveBeenCalledOnce();
  });

  it("keeps an explicit EQ and enabled effects", () => {
    const dispatcherConfig = { eq: [{ band: 1, gain: 0.2 }], disableCompressor: false, disableReverb: false };
    const ready = vi.fn();
    events.emit("willPlayTrack", {}, song(), { dispatcherConfig }, ready);
    expect(dispatcherConfig).toEqual({ eq: [{ band: 1, gain: 0.2 }], disableCompressor: false, disableReverb: false });
    expect(ready).toHaveBeenCalledOnce();
  });
});

type PlayerState = "playing" | "paused" | "loading" | "idle";

/**
 * A queue with the part of the audio player a skip depends on, as measured on
 * the real one: a forced stop ends the loaded song at once, and the player
 * reports that song finished from inside the call.
 */
function fakeQueue(metadata: Record<string, unknown> = {}, { state = "playing", loaded }: { state?: PlayerState; loaded?: unknown } = {}): any {
  const channel = { members: { filter: () => ({ size: 1 }) } };
  const queue: any = {
    guild: { id: "g1", members: { me: { voice: { channel } } } },
    metadata,
    tracks: { size: 0, at: () => undefined },
    state,
    currentTrack: loaded ?? null,
    repeatMode: QueueRepeatMode.OFF,
    setRepeatMode: vi.fn((mode: QueueRepeatMode) => {
      queue.repeatMode = mode;
    }),
    // A seek or effect change in progress: the player ignores the end of a song meanwhile.
    transitioning: false,
    isTransitioning: () => queue.transitioning,
    setTransitioning: (value: boolean) => {
      queue.transitioning = value;
    },
    node: {
      setPaused: vi.fn(),
      stop: vi.fn(),
      isPaused: () => queue.state === "paused",
      isPlaying: () => queue.state === "playing",
      isIdle: () => queue.state === "idle"
    },
    dispatcher: {
      audioPlayer: {
        state: { status: "idle" } as Record<string, unknown>,
        once: vi.fn(),
        stop: vi.fn((force?: boolean) => {
          if (!force || queue.state === "idle") return false;
          queue.state = "idle";
          if (loaded) events.emit("playerFinish", queue, loaded);
          return true;
        })
      }
    },
    channel,
    deleted: false
  };
  return queue;
}

/** The song starts, plays for `ms` of the (faked) clock and the player reports it finished. */
function playThrough(queue: any, track: any, ms: number = track.durationMS): void {
  events.emit("playerStart", queue, track);
  vi.advanceTimersByTime(ms);
  events.emit("playerFinish", queue, track);
}

const recorded = () => record.mock.calls.map(([event]) => event as any);

describe("a song coming back after a restart", () => {
  beforeEach(() => {
    record.mockClear();
    songPlayed.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("is a resume, not another play", () => {
    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000, paused: false } });

    events.emit("playerStart", queue, track);

    expect(recorded().map((e) => [e.kind, e.event])).toEqual([["track", "resume"]]);
    expect(songPlayed).not.toHaveBeenCalled();
    expect(queue.node.setPaused).not.toHaveBeenCalled();
  });

  it("is paused again once it starts, if someone had paused it", () => {
    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000, paused: true } });

    events.emit("playerStart", queue, track);

    expect(queue.node.setPaused).toHaveBeenCalledWith(true);
  });

  it("credits only the part played after the restart, then counts as a normal song again", () => {
    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000 } });

    playThrough(queue, track, 143_000);

    expect(playtime).toHaveBeenCalledWith("g1", 143);
    expect(queue.metadata.resumed).toBeUndefined();

    // Looping: the same song starts over and is a play of its own.
    record.mockClear();
    events.emit("playerStart", queue, track);
    expect(recorded().map((e) => e.event)).toEqual(["start"]);
    expect(songPlayed).toHaveBeenCalledTimes(1);
  });

  it("says in its \"finish\" how much played after the restart, for whoever adds up listening time", () => {
    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000 } });

    playThrough(queue, track, 143_000);

    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["resume", undefined],
      ["finish", 143_000]
    ]);

    // Any other "finish" stands for the whole song.
    record.mockClear();
    const other = song();
    playThrough(queue, other);
    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["start", undefined],
      ["finish", undefined]
    ]);
  });

  it("leaves other songs counted as before", () => {
    const track = song();
    const other = song();
    const queue = fakeQueue({ resumed: { track: other, fromMs: 97_000, paused: true } });

    playThrough(queue, track);

    expect(recorded().map((e) => e.event)).toEqual(["start", "finish"]);
    expect(songPlayed).toHaveBeenCalledWith("g1");
    expect(queue.node.setPaused).not.toHaveBeenCalled();
    expect(playtime).toHaveBeenCalledWith("g1", 240);
  });
});

// 2026-12-31: with several servers listening, the player had no audio ready and sent silence instead.
// Songs ended up to a minute late and no event said so.
describe("the sound missing from a song", () => {
  beforeEach(() => {
    record.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  const playing = (track = song()) => {
    const queue = fakeQueue();
    const audio = { playbackDuration: 0 };
    queue.dispatcher.audioResource = audio;
    events.emit("playerStart", queue, track);
    return { queue, track, audio };
  };
  const end = () => recorded().at(-1);

  it("is the time the song was on and gave none", () => {
    const { queue, track, audio } = playing();
    vi.advanceTimersByTime(270_000);
    audio.playbackDuration = 240_000;
    // The dispatcher has let go of the audio by the time it reports the end.
    queue.dispatcher.audioResource = null;
    events.emit("playerFinish", queue, track);
    expect([end().event, end().cutMs]).toEqual(["finish", 30_000]);
  });

  it("leaves the pauses out", () => {
    const { queue, track, audio } = playing();
    vi.advanceTimersByTime(10_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(60_000);
    events.emit("playerResume", queue);
    vi.advanceTimersByTime(12_000);
    audio.playbackDuration = 20_000;
    events.emit("playerSkip", queue, track, "MANUAL", "");
    expect([end().event, end().playedMs, end().cutMs]).toEqual(["skip", 22_000, 2_000]);
  });

  it("is never less than none: the player catches up after a short wait", () => {
    const { queue, track, audio } = playing();
    vi.advanceTimersByTime(240_000);
    audio.playbackDuration = 240_300;
    events.emit("playerFinish", queue, track);
    expect(end().cutMs).toBe(0);
  });

  it("is not known after a seek or an effect, which play the song from new audio", () => {
    const { queue, track, audio } = playing();
    vi.advanceTimersByTime(30_000);
    audio.playbackDuration = 30_000;
    events.emit("willPlayTrack", queue, track, { dispatcherConfig: {} }, vi.fn());
    vi.advanceTimersByTime(210_000);
    events.emit("playerFinish", queue, track);
    expect(end().event).toBe("finish");
    expect(end()).not.toHaveProperty("cutMs");
  });

  it("does not count the wait for an older song that \"previous\" puts over this one", () => {
    const { queue, audio } = playing();
    vi.advanceTimersByTime(30_000);
    audio.playbackDuration = 30_000;
    const older = song();
    events.emit("willPlayTrack", queue, older, { dispatcherConfig: {}, playerConfig: {} }, vi.fn());
    vi.advanceTimersByTime(7_000);
    events.emit("playerStart", queue, older);
    const replaced = recorded().find((e) => e.event === "skip");
    expect(replaced.reason).toBe("replaced");
    expect(replaced).not.toHaveProperty("cutMs");
  });

  it("is not known when an effect was chosen while the song was loading", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("willPlayTrack", queue, track, { dispatcherConfig: {}, playerConfig: { transitionMode: true } }, vi.fn());
    queue.dispatcher.audioResource = { playbackDuration: 0 };
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(60_000);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    expect(end().event).toBe("skip");
    expect(end()).not.toHaveProperty("cutMs");

    // The next song is measured again.
    const next = song();
    queue.dispatcher.audioResource = { playbackDuration: 5_000 };
    events.emit("playerStart", queue, next);
    vi.advanceTimersByTime(6_000);
    events.emit("playerSkip", queue, next, "MANUAL", "");
    expect(end().cutMs).toBe(1_000);
  });

  it("is not known when the replay of a skipped song takes over the next one", () => {
    const { queue, track } = playing();
    events.emit("playerTrigger", queue, track, "normal");
    events.emit("playerTrigger", queue, song(), "filters");
    vi.advanceTimersByTime(60_000);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    expect(end().event).toBe("skip");
    expect(end()).not.toHaveProperty("cutMs");
  });

  it("is said of a song that ended without sound", () => {
    const { queue, track } = playing();
    vi.advanceTimersByTime(300);
    events.emit("playerFinish", queue, track);
    expect([end().event, end().cutMs]).toEqual(["error", 300]);
  });
});

describe("the last song played", () => {
  beforeEach(() => record.mockClear());

  it("is remembered for when the queue is empty (now playing, autoplay's next pick)", () => {
    const queue = fakeQueue();
    const track = song();

    events.emit("playerStart", queue, track);

    expect(queue.metadata.currentTrack).toBe(track);
  });

  // A game can borrow a 24/7 queue after the music ended: "Keep playing" and
  // autoplay must go on from the last real song, not from a round's preview.
  it("is not replaced by a guess-the-song preview", () => {
    const lastSong = song();
    const queue = fakeQueue({ guessGame: true, currentTrack: lastSong });

    events.emit("playerStart", queue, { ...song(), title: "Guess the song · round 1", author: "Guess the Song" });

    expect(queue.metadata.currentTrack).toBe(lastSong);
    expect(record).not.toHaveBeenCalled();
  });
});

// discord-player pauses a queue whose voice channel emptied and resumes it
// when someone joins. A skip from the web dashboard needs nobody in voice.
describe("a song that starts while everyone is away", () => {
  const away = (queue: any) => {
    queue.__pausedOnEmpty = true;
    queue.channel = { members: { filter: () => ({ size: 0 }) } };
    return queue;
  };

  it("waits paused, like the song before it, until someone is back", () => {
    const queue = away(fakeQueue());

    events.emit("playerStart", queue, song());

    expect(queue.node.setPaused).toHaveBeenCalledWith(true);
  });

  it("plays when people are listening, whatever the player last noted", () => {
    const queue = away(fakeQueue());
    queue.channel = { members: { filter: () => ({ size: 2 }) } };

    events.emit("playerStart", queue, song());

    expect(queue.node.setPaused).not.toHaveBeenCalled();
  });

  it("plays in an empty channel the player did not pause for (a song started from the dashboard)", () => {
    const queue = away(fakeQueue());
    queue.__pausedOnEmpty = false;

    events.emit("playerStart", queue, song());

    expect(queue.node.setPaused).not.toHaveBeenCalled();
  });
});

// A deleted queue has let go of its voice channel by the time the player
// reports it: what is left to go by is the bot's own voice state.
describe("why a session ended", () => {
  beforeEach(() => record.mockClear());

  const voiceWith = (people: number) => ({ channel: { members: { filter: () => ({ size: people }) } } });
  const reasonWhen = (voice: unknown) => {
    const queue = fakeQueue();
    queue.guild.members.me.voice = voice;
    events.emit("playerStart", queue, song());
    queue.channel = null;
    events.emit("queueDelete", queue);
    return recorded().find((e) => e.event === "stop")?.reason;
  };

  it("is a stop when someone ended it with people still listening", () => {
    expect(reasonWhen(voiceWith(2))).toBe("stopped");
  });

  it("is an empty channel when nobody was left to play for", () => {
    expect(reasonWhen(voiceWith(0))).toBe("emptyChannel");
  });

  it("is a disconnect when the bot is no longer in a voice channel", () => {
    expect(reasonWhen({ channel: null })).toBe("disconnect");
  });
});

describe("what a song's events say of how it was heard", () => {
  beforeEach(() => record.mockClear());

  it("says at the start how its audio was got", () => {
    const track = song();
    service.fetched.set(track, { ms: 14_820.4, by: "remote", why: "botCheck" });
    const queue = fakeQueue();
    events.emit("playerStart", queue, track);
    events.emit("playerStart", fakeQueue(), song()); // a station: nothing was fetched

    expect(recorded()).toMatchObject([{ event: "start", fetchMs: 14_820, fetchedBy: "remote", fetchWhy: "botCheck" }, { event: "start" }]);
    expect(recorded()[1]).not.toHaveProperty("fetchMs");
  });

  it.each([
    ["one person trying it out", 1],
    ["a crowd", 7]
  ])("says how many were listening when the bot was disconnected: %s", (_who, size) => {
    const queue = fakeQueue();
    queue.channel = { members: { filter: () => ({ size }) } };
    events.emit("playerStart", queue, song());
    // The queue has let go of its channel by the time it reports the end.
    queue.channel = null;
    queue.guild.members.me.voice = { channel: null };
    events.emit("queueDelete", queue);

    expect(recorded().filter((e) => e.event === "stop")).toMatchObject([{ reason: "disconnect", heardBy: size }]);
  });

  it("counts the channel the bot was moved to, not the one the song started in", () => {
    const queue = fakeQueue();
    queue.channel = { members: { filter: () => ({ size: 0 }) } };
    events.emit("playerStart", queue, song());
    const state = (id: string, size: number) => ({ id, guild: { client: { user: { id: "bot" } } }, channel: { members: { filter: () => ({ size }) } } });
    events.emit("voiceStateUpdate", queue, {}, state("bot", 4));
    events.emit("voiceStateUpdate", queue, {}, state("a member", 9));
    events.emit("voiceStateUpdate", queue, {}, { ...state("bot", 0), channel: null });
    queue.channel = null; // as the player leaves it by then
    events.emit("queueDelete", queue);

    expect(recorded().filter((e) => e.event === "stop")).toMatchObject([{ heardBy: 4 }]);
  });
});

// discord.js tears the voice connection down when the bot is kicked, without
// the voice state update the player goes by: the player hears of nothing.
describe("the bot is removed from a server", () => {
  beforeEach(() => record.mockClear());
  afterEach(() => {
    delete service.player.nodes;
  });

  /** The player's queues, with `queue` as the one of server g1. */
  const sessions = (queue?: any) => {
    service.player.nodes = { get: (id: string) => (queue && id === queue.guild.id ? queue : undefined) };
  };

  it("ends the session there: the song is recorded as stopped, with the time it played", () => {
    vi.useFakeTimers();
    try {
      const queue = fakeQueue();
      queue.delete = vi.fn(() => events.emit("queueDelete", queue));
      sessions(queue);
      events.emit("playerStart", queue, song());
      vi.advanceTimersByTime(40_000);
      // The server's channels are forgotten before the bot hears it was removed.
      queue.guild.members.me.voice = { channel: null };
      queue.channel = null;

      service.onRemovedFromGuild("g1");

      expect(queue.delete).toHaveBeenCalledTimes(1);
      expect(recorded().filter((e) => e.event === "stop").map((e) => [e.reason, e.playedMs])).toEqual([["removed", 40_000]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("has nothing to end where no music was playing", () => {
    sessions();

    service.onRemovedFromGuild("g1");

    expect(recorded()).toEqual([]);
  });
});

// "Previous" plays the song before over the one playing: the player starts it
// and reports no end for the song it cut.
describe("a song another one is played over", () => {
  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("is recorded as cut short, with the time it played", () => {
    const queue = fakeQueue();
    const cut = { ...song(), title: "Cut" };
    events.emit("playerStart", queue, cut);
    vi.advanceTimersByTime(35_000);

    events.emit("playerStart", queue, { ...song(), title: "Before" });

    expect(recorded().map((e) => [e.title, e.event, e.reason, e.playedMs])).toEqual([
      ["Cut", "start", undefined, undefined],
      ["Cut", "skip", "replaced", 35_000],
      ["Before", "start", undefined, undefined]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 35]]);
  });

  it("leaves the song that replaced it playing and counted as any other", () => {
    const queue = fakeQueue();
    const before = song();
    events.emit("playerStart", queue, song());
    vi.advanceTimersByTime(35_000);
    events.emit("playerStart", queue, before);
    record.mockClear();
    playtime.mockClear();
    vi.advanceTimersByTime(240_000);

    events.emit("playerFinish", queue, before);

    expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
    expect(recorded().map((e) => e.event)).toEqual(["finish"]);
    expect(playtime.mock.calls).toEqual([["g1", 240]]);
  });

  it("is not there when the song before it ended first", () => {
    const queue = fakeQueue();
    const first = song();
    events.emit("playerStart", queue, first);
    events.emit("playerFinish", queue, first);
    record.mockClear();

    events.emit("playerStart", queue, song());

    expect(recorded().map((e) => e.event)).toEqual(["start"]);
  });
});

describe("the time a song sat paused", () => {
  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  const played = () =>
    recorded()
      .filter((e) => e.playedMs !== undefined)
      .map((e) => [e.event, e.playedMs]);

  it("is not listening time when the song is then skipped", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(30_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(10 * 60_000);

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(played()).toEqual([["skip", 30_000]]);
    expect(playtime.mock.calls).toEqual([["g1", 30]]);
  });

  it("is left out, and what played after the resume is counted", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(30_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(60_000);
    events.emit("playerResume", queue);
    vi.advanceTimersByTime(20_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(5_000);
    events.emit("playerResume", queue);
    vi.advanceTimersByTime(10_000);

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(played()).toEqual([["skip", 60_000]]);
  });

  it("is not listening time when the session is then stopped", () => {
    const queue = fakeQueue();
    events.emit("playerStart", queue, song());
    vi.advanceTimersByTime(30_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(5 * 60_000);

    events.emit("queueDelete", queue);

    expect(played()).toEqual([["stop", 30_000]]);
    expect(playtime.mock.calls).toEqual([["g1", 30]]);
  });

  it("does not carry over to the next song", () => {
    const queue = fakeQueue();
    const first = song();
    const second = song();
    events.emit("playerStart", queue, first);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(60_000);
    events.emit("playerSkip", queue, first, "MANUAL", "");
    events.emit("playerResume", queue);
    record.mockClear();

    events.emit("playerStart", queue, second);
    vi.advanceTimersByTime(15_000);
    events.emit("playerSkip", queue, second, "MANUAL", "");

    expect(played()).toEqual([["skip", 15_000]]);
  });
});

describe("skipping a song", () => {
  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  /** A song that starts, plays for `ms` and is skipped; the player reports it finished a moment later. */
  function skipAfter(queue: any, track: any, ms: number): void {
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(ms);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    events.emit("playerFinish", queue, track);
  }

  it("counts the part that played, not the whole song, and is not a finished song", () => {
    const queue = fakeQueue();

    skipAfter(queue, song(), 35_000);

    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["start", undefined],
      ["skip", 35_000]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 35]]);
  });

  it("counts only what played after a restart for a song that came back and was skipped", () => {
    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000 } });

    skipAfter(queue, track, 20_000);

    expect(playtime.mock.calls).toEqual([["g1", 20]]);
    expect(queue.metadata.resumed).toBeUndefined();
  });

  it("lets the same song finish normally when it plays again", () => {
    const track = song();
    const queue = fakeQueue();
    skipAfter(queue, track, 35_000);
    record.mockClear();
    playtime.mockClear();

    playThrough(queue, track);

    expect(recorded().map((e) => e.event)).toEqual(["start", "finish"]);
    expect(playtime.mock.calls).toEqual([["g1", 240]]);
  });

  it("does not hold a skip against the song's next play when the player never reported the first one finished", () => {
    const track = song();
    const queue = fakeQueue();
    events.emit("playerStart", queue, track);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    record.mockClear();

    playThrough(queue, track);

    expect(recorded().map((e) => e.event)).toEqual(["start", "finish"]);
  });

  it("counts nothing for a song skipped before it started", () => {
    const queue = fakeQueue();
    const failed = song();

    // It failed to load: the player skips it without ever starting it and,
    // with nothing queued behind it, still reports it finished.
    events.emit("playerSkip", queue, failed, "ERR_NO_STREAM", "");
    events.emit("playerFinish", queue, failed);

    expect(recorded().map((e) => [e.event, e.reason, e.playedMs])).toEqual([["skip", "ERR_NO_STREAM", undefined]]);
    expect(playtime).not.toHaveBeenCalled();

    // Queued again later, it loads and plays through: a finished song like any other.
    playThrough(queue, failed);
    expect(playtime.mock.calls).toEqual([["g1", 240]]);
  });

  // The player drops a skipped song by playing a moment of silence to its
  // end. A song that is still loading or paused never plays it: the queue
  // would wait behind it, for good if it was loading.
  it("ends a song that is still loading at once, and counts nothing for it", () => {
    const track = song();
    const queue = fakeQueue({}, { state: "loading", loaded: track });

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(queue.state).toBe("idle");
    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([["skip", undefined]]);
    expect(playtime).not.toHaveBeenCalled();
  });

  // The first song of a session loads while the bot is still joining the
  // voice channel. The player sits idle with it and starts it once it is in.
  it("ends the stream of a song that is waiting for the voice connection, so it never starts", () => {
    const track = song();
    const queue = fakeQueue({}, { state: "idle" });
    const playStream = { destroy: vi.fn() };
    queue.dispatcher.audioResource = { ended: false, metadata: track, playStream };

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(playStream.destroy).toHaveBeenCalled();
    expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
  });

  // Between two songs the player is idle with nothing loaded while the next
  // one's stream is fetched, and it starts that song when the stream arrives.
  describe("while its stream is still being fetched", () => {
    /** The player takes the stream of `loaded` and starts buffering it; returns once the service has reacted. */
    async function streamArrives(queue: any, loaded: unknown): Promise<void> {
      const [, onChange] = queue.dispatcher.audioPlayer.once.mock.calls[0];
      queue.state = "loading";
      queue.dispatcher.audioPlayer.state = { status: "buffering", resource: { metadata: loaded } };
      onChange({ status: "idle" }, queue.dispatcher.audioPlayer.state);
      await Promise.resolve();
    }

    it("ends the song the moment the player takes its stream, before any of it plays", async () => {
      const track = song();
      const queue = fakeQueue({}, { state: "idle", loaded: track });

      events.emit("playerSkip", queue, track, "MANUAL", "");
      expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
      await streamArrives(queue, track);

      expect(queue.dispatcher.audioPlayer.stop).toHaveBeenCalledWith(true);
      expect(queue.state).toBe("idle");
      expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([["skip", undefined]]);
    });

    it("does the same for a song stopped on a server where the bot stays", async () => {
      const track = song();
      const queue = fakeQueue({}, { state: "idle", loaded: track });

      service.stopMusic(queue);
      await streamArrives(queue, track);

      expect(queue.state).toBe("idle");
      expect(recorded()).toEqual([]);
    });

    it("leaves another song alone when that is what the player takes next", async () => {
      const track = song();
      const queue = fakeQueue({}, { state: "idle", loaded: track });

      events.emit("playerSkip", queue, track, "MANUAL", "");
      await streamArrives(queue, song());

      expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
    });
  });

  it("is recorded once when skip is pressed twice before the song is over", () => {
    const track = song();
    const queue = fakeQueue();
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(35_000);

    events.emit("playerSkip", queue, track, "MANUAL", "");
    events.emit("playerSkip", queue, track, "MANUAL", "");
    events.emit("playerFinish", queue, track);

    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["start", undefined],
      ["skip", 35_000]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 35]]);
  });

  it("still ends the song on the second press when the first did not", () => {
    const track = song();
    const queue = fakeQueue({}, { loaded: track });
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(35_000);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    // Everyone left before the moment of silence had played: the player paused, and the song stays.
    queue.state = "paused";

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(queue.state).toBe("idle");
    expect(recorded().filter((e) => e.event === "skip")).toHaveLength(1);
  });

  it("leaves an idle player alone when the song it holds is already over", () => {
    const queue = fakeQueue({}, { state: "idle" });
    const playStream = { destroy: vi.fn() };
    queue.dispatcher.audioResource = { ended: true, playStream };

    events.emit("playerSkip", queue, song(), "MANUAL", "");

    expect(playStream.destroy).not.toHaveBeenCalled();
  });

  it("ends a paused song at once, without playing any more of it", () => {
    const track = song();
    const queue = fakeQueue({}, { loaded: track });
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(35_000);
    queue.state = "paused";

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(queue.state).toBe("idle");
    expect(queue.node.setPaused).not.toHaveBeenCalled();
    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["start", undefined],
      ["skip", 35_000]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 35]]);
  });

  it("does the same in a guess-the-song game", () => {
    const track = song();
    const queue = fakeQueue({ guessGame: true }, { state: "loading", loaded: track });

    events.emit("playerSkip", queue, track, "MANUAL", "");

    expect(queue.state).toBe("idle");
    expect(record).not.toHaveBeenCalled();
  });

  it("lets a playing song end by itself", () => {
    const queue = fakeQueue();

    events.emit("playerSkip", queue, song(), "MANUAL", "");

    expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
    expect(recorded().map((e) => [e.event, e.reason])).toEqual([["skip", "MANUAL"]]);
  });

  it("leaves the player alone when a song failed to load: it moves on by itself", () => {
    const queue = fakeQueue({}, { state: "paused" });

    events.emit("playerSkip", queue, song(), "ERR_NO_STREAM", "");

    expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
    expect(queue.node.setPaused).not.toHaveBeenCalled();
  });
});

// The stop button on a 24/7 server: the music stops, the bot stays.
describe("stopping the music but keeping the session", () => {
  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("records the song as stopped, with the time it played, not as finished", () => {
    const track = song();
    const queue = fakeQueue({}, { loaded: track });
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(35_000);

    service.stopMusic(queue);
    // A playing song ends by itself a moment later, and the player reports it finished.
    events.emit("playerFinish", queue, track);

    expect(queue.node.stop).toHaveBeenCalled();
    expect(queue.dispatcher.audioPlayer.stop).not.toHaveBeenCalled();
    expect(recorded().map((e) => [e.event, e.reason, e.playedMs])).toEqual([
      ["start", undefined, undefined],
      ["stop", "stopped", 35_000]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 35]]);
  });

  // Left to itself the player keeps a paused or still loading song, and every later /play waits behind it.
  it("ends a paused song outright", () => {
    const track = song();
    const queue = fakeQueue({}, { loaded: track });
    events.emit("playerStart", queue, track);
    queue.state = "paused";

    service.stopMusic(queue);

    expect(queue.state).toBe("idle");
    expect(recorded().map((e) => e.event)).toEqual(["start", "stop"]);
  });

  it("ends a song that is still loading, which is not a song played", () => {
    const track = song();
    const queue = fakeQueue({}, { state: "loading", loaded: track });

    service.stopMusic(queue);

    expect(queue.state).toBe("idle");
    expect(record).not.toHaveBeenCalled();
    expect(playtime).not.toHaveBeenCalled();
  });

  // The player decides what comes next when a song ends: a looped song starts again.
  it.each([QueueRepeatMode.TRACK, QueueRepeatMode.QUEUE])("turns the loop off before the song ends (repeat mode %i)", (mode) => {
    const track = song();
    const queue = fakeQueue({}, { loaded: track });
    queue.repeatMode = mode;
    events.emit("playerStart", queue, track);

    service.stopMusic(queue);

    expect(queue.repeatMode).toBe(QueueRepeatMode.OFF);
    expect(queue.setRepeatMode.mock.invocationCallOrder[0]).toBeLessThan(queue.node.stop.mock.invocationCallOrder[0]);
  });
});

describe("a song whose stream failed", () => {
  const failure = () => new Error("ERROR: [youtube] abc: Video unavailable");
  const notified = vi.spyOn(service, "notifyTrackFailed").mockResolvedValue(undefined);

  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    notified.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  const tracks = () =>
    recorded()
      .filter((e) => e.kind === "track")
      .map((e) => [e.event, e.playedMs]);
  const errors = () => recorded().filter((e) => e.kind === "error");

  it("is not a song played to its end when it never started", () => {
    const queue = fakeQueue();
    const track = song();

    // The player reports the failure, drops the song and reports it finished.
    events.emit("playerError", queue, failure(), track);
    events.emit("playerFinish", queue, track);

    expect(tracks()).toEqual([["error", undefined]]);
    expect(playtime).not.toHaveBeenCalled();
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it("counts the part that played when it failed mid-song", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(30_000);

    events.emit("playerError", queue, failure(), track);
    events.emit("playerFinish", queue, track);

    expect(tracks()).toEqual([
      ["start", undefined],
      ["error", 30_000]
    ]);
    expect(playtime.mock.calls).toEqual([["g1", 30]]);
  });

  it("is reported once, though the player repeats the failure as queue errors", () => {
    const queue = fakeQueue();

    events.emit("playerError", queue, failure(), song());
    events.emit("error", queue, failure());
    events.emit("error", queue, failure());

    expect(errors()).toHaveLength(1);
  });

  it("still reports other queue errors, and the same failure on a later song", () => {
    const queue = fakeQueue();
    const next = song();
    events.emit("playerError", queue, failure(), song());

    events.emit("error", queue, new Error("voice connection lost"));
    events.emit("playerStart", queue, next);
    events.emit("error", queue, failure());

    expect(errors().map((e) => e.message)).toEqual([failure().message, "voice connection lost", failure().message]);
  });

  it("tells the channel once when the player reports it as both a skip and an error", () => {
    const queue = fakeQueue({}, { state: "idle" });
    const track = song();

    // A song the player could not get a stream for at all.
    events.emit("playerSkip", queue, track, "ERR_NO_STREAM", "Could not extract stream for this track");
    events.emit("playerError", queue, new Error("Could not extract stream for this track"), track);

    expect(notified).toHaveBeenCalledTimes(1);
    expect(tracks().map(([event]) => event)).toEqual(["skip", "error"]);
  });

  // A seek or an effect change plays the song again through a new download.
  // Until that one plays, the player ignores the end of a song.
  describe("while the song was being replayed for a seek or an effect", () => {
    it("calls the switch off, so the end of the dead stream moves the queue on", () => {
      const queue = fakeQueue();
      const track = song();
      events.emit("playerStart", queue, track);
      events.emit("playerError", queue, failure(), track);
      queue.transitioning = true;
      queue.dispatcher.audioResource = { ended: true, metadata: track };

      // The player's own repeat of the failure: nothing to report, but the last word before it goes idle.
      events.emit("error", queue, failure());

      expect(queue.transitioning).toBe(false);
    });

    it("leaves a switch alone while its stream is alive", () => {
      const queue = fakeQueue();
      queue.transitioning = true;
      queue.dispatcher.audioResource = { ended: false };

      events.emit("error", queue, new Error("voice connection hiccup"));

      expect(queue.transitioning).toBe(true);
    });
  });

  // The download failed while the bot was still joining the voice channel:
  // the player then refuses the dead stream and leaves the queue waiting.
  describe("before the bot had joined voice", () => {
    const refused = () => new Error("Cannot play a resource that has already ended.");

    function waitingQueue(state: PlayerState, resource: Record<string, unknown> | null): any {
      const queue = fakeQueue({}, { state });
      queue.dispatcher.audioResource = resource;
      queue.dispatcher.playStream = vi.fn(async () => undefined);
      return queue;
    }

    it("has the player report the dead song finished, so the next one starts", () => {
      const resource = { ended: true };
      const queue = waitingQueue("idle", resource);

      events.emit("error", queue, refused());
      events.emit("error", queue, new Error("voice connection lost"));

      expect(queue.dispatcher.playStream.mock.calls).toEqual([[resource]]);
    });

    // Skipped or stopped before the bot was in: the song's stream was ended on
    // purpose, and the player refusing it is how the queue gets to move on.
    it("is not an error when the song was dropped on purpose", () => {
      const track = song();
      const resource = { ended: false, metadata: track, playStream: { destroy: vi.fn() } };
      const queue = waitingQueue("idle", resource);
      events.emit("playerSkip", queue, track, "MANUAL", "");
      resource.ended = true;
      record.mockClear();

      events.emit("error", queue, refused());

      expect(recorded().filter((e) => e.kind === "error")).toEqual([]);
      expect(queue.dispatcher.playStream.mock.calls).toEqual([[resource]]);
    });

    it("does not touch a player that has a live song, is busy, or has nothing loaded", () => {
      const live = waitingQueue("idle", { ended: false });
      const busy = waitingQueue("loading", { ended: true });
      const empty = waitingQueue("idle", null);

      for (const queue of [live, busy, empty]) events.emit("error", queue, new Error("voice connection lost"));

      for (const queue of [live, busy, empty]) expect(queue.dispatcher.playStream).not.toHaveBeenCalled();
    });
  });

  it("lets the same song count normally when it plays later", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("playerError", queue, failure(), track);
    record.mockClear();

    playThrough(queue, track);

    expect(tracks().map(([event]) => event)).toEqual(["start", "finish"]);
    expect(playtime.mock.calls).toEqual([["g1", 240]]);
  });
});

describe("a session saved for after a restart", () => {
  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
  });

  it("reports the stop as a restart, whatever tore the queue down", () => {
    const track = song();
    const queue = fakeQueue();
    events.emit("playerStart", queue, track);
    record.mockClear();

    queue.metadata.restarting = true;
    events.emit("queueDelete", queue);
    events.emit("disconnect", queue);

    expect(recorded().map((e) => [e.event, e.reason])).toEqual([["stop", "restart"]]);
  });
});

describe("play history across a restart", () => {
  it("has one entry for a looping song that was cut and came back", async () => {
    const history = PlayHistoryService.getInstance();
    vi.spyOn(history, "isAvailable").mockReturnValue(true);
    const create = vi.spyOn(PlayHistory, "create").mockResolvedValue(undefined as never);

    const track = song();
    const queue = fakeQueue({ resumed: { track, fromMs: 97_000 } });
    queue.repeatMode = 1;

    // Back after the restart: already in the history from before it.
    await history.record(queue, track);
    // The loop starts it over: still the same entry.
    queue.metadata.resumed = undefined;
    await history.record(queue, track);
    expect(create).not.toHaveBeenCalled();

    // A different song is a new entry.
    await history.record(queue, { ...song(), url: "https://www.youtube.com/watch?v=bbbbbbbbbbb" });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("what the session log hears from the player (ended card: feedback ask, save as playlist)", () => {
  beforeEach(() => {
    takeSession("g1");
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("keeps every song that started and the longest time one played", () => {
    const first = song();
    const second = { ...song(), title: "Second", url: "https://www.youtube.com/watch?v=bbbbbbbbbbb" };
    const queue = fakeQueue();

    events.emit("playerStart", queue, first);
    vi.advanceTimersByTime(240_000);
    events.emit("playerFinish", queue, first);
    events.emit("playerStart", queue, second);

    const session = takeSession("g1")!;
    expect(session.tracks.map((t) => t.title)).toEqual(["Song", "Second"]);
    expect(session.last?.title).toBe("Second");
    expect(session.longestMs).toBe(240_000);
  });

  it("does not take a song that finished early (a stream that died) for a full listen", () => {
    const queue = fakeQueue();
    const died = song();
    events.emit("playerStart", queue, died);
    vi.advanceTimersByTime(20_000);
    events.emit("playerFinish", queue, died);
    expect(takeSession("g1")?.longestMs).toBe(20_000);
  });

  it("counts the song still playing for the time it played, pauses out", () => {
    const queue = fakeQueue();
    events.emit("playerStart", queue, song());
    vi.advanceTimersByTime(25_000);
    events.emit("playerPause", queue);
    vi.advanceTimersByTime(600_000);
    events.emit("playerResume", queue);
    vi.advanceTimersByTime(10_000);
    expect(takeSession("g1", service.openTrackPlayedMs(queue))?.longestMs).toBe(35_000);
  });

  it("hears nothing of a guess-the-song game", () => {
    takeSession("g1");
    events.emit("playerStart", fakeQueue({ guessGame: true }), song());
    expect(takeSession("g1")).toBeNull();
  });
});

// The player waits `connectionTimeout` for the voice connection and gives up
// with an AbortError. The song it was about to play stays loaded, so the queue
// counts as playing while nothing sounds, and every later /play only queues
// behind it (prod 12-15 and 12-18: two servers silent for 18 h and for good).
describe("a voice connection that never gets ready", () => {
  beforeEach(() => record.mockClear());

  const aborted = () => Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" });
  /** A queue whose song is loaded but was never handed to the audio player, voice in `status`. */
  const stuck = (metadata: Record<string, unknown> = {}, status: string | null = "signalling") => {
    const queue = fakeQueue(metadata, { state: "idle" });
    queue.connection = status === null ? null : { state: { status } };
    queue.dispatcher.audioResource = { ended: false };
    queue.delete = vi.fn(() => {
      queue.deleted = true;
    });
    return queue;
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it("ends the session, so the next /play joins the channel again", async () => {
    const queue = stuck();

    events.emit("error", queue, aborted());
    await settle();

    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it("ends it after the player is done raising the error, not from inside it", () => {
    const queue = stuck();

    events.emit("error", queue, aborted());

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("ends it once when the player reports the failure twice", async () => {
    const queue = stuck();

    events.emit("error", queue, new Error("Cannot perform IP discovery - socket closed"));
    events.emit("error", queue, aborted());
    await settle();

    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it("does the same when the connection itself failed before the timeout", async () => {
    const queue = stuck();

    events.emit("error", queue, new Error("Cannot perform IP discovery - socket closed"));
    await settle();

    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it("is still recorded as a player error", async () => {
    events.emit("error", stuck(), aborted());
    await settle();

    expect(recorded().filter((e) => e.kind === "error").map((e) => e.message)).toEqual(["The operation was aborted"]);
  });

  it("leaves a queue alone once its voice is ready", async () => {
    const queue = stuck({}, "ready");

    events.emit("error", queue, aborted());
    await settle();

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("leaves a queue with no voice connection alone", async () => {
    const queue = stuck({}, null);

    events.emit("error", queue, aborted());
    await settle();

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("leaves a song that is playing alone (an error while voice reconnects)", async () => {
    const queue = stuck({}, "connecting");
    queue.dispatcher.audioPlayer.state = { status: "autopaused" };

    events.emit("error", queue, new Error("Unexpected server response: 521"));
    await settle();

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("leaves a dead song to the usual handling (its stream already ended)", async () => {
    const queue = stuck();
    queue.dispatcher.audioResource = { ended: true };
    queue.dispatcher.playStream = vi.fn(async () => undefined);

    events.emit("error", queue, new Error("Video unavailable"));
    await settle();

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("leaves a guess-the-song game's queue to the game", async () => {
    const queue = stuck({ guessGame: true });

    events.emit("error", queue, aborted());
    await settle();

    expect(queue.delete).not.toHaveBeenCalled();
  });
});

// FFmpeg crashing on a song's address, or finding no audio in it, reaches the
// player as a stream that ends at once: it reports the song finished.
describe("a song that ends without a sound", () => {
  let told: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    record.mockClear();
    playtime.mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
    told = vi.spyOn(service, "notifyTrackFailed").mockResolvedValue(undefined);
  });
  afterEach(() => {
    told.mockRestore();
    vi.useRealTimers();
  });

  it("is a failure in the records, not a song listened to, and the channel is told", () => {
    const queue = fakeQueue();
    const track = song();

    playThrough(queue, track, 400);

    expect(recorded().map((e) => [e.event, e.playedMs])).toEqual([
      ["start", undefined],
      ["error", 400]
    ]);
    expect(recorded()[1].error ?? recorded()[1].reason ?? recorded()[1].message).toMatch(/no sound/);
    expect(playtime).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledWith(queue, track);
  });

  it("is told once for a whole list of them, and again for one much later", () => {
    const queue = fakeQueue();

    for (let i = 0; i < 40; i++) playThrough(queue, song(), 300);
    expect(told).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    playThrough(queue, song(), 300);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("does not take a short sound, or the last seconds after a restart, for a failure", () => {
    const jingle = { ...song(), durationMS: 900 };
    playThrough(fakeQueue(), jingle);

    const track = song();
    playThrough(fakeQueue({ resumed: { track, fromMs: 239_500 } }), track, 500);

    expect(recorded().map((e) => e.event)).toEqual(["start", "finish", "resume", "finish"]);
    expect(told).not.toHaveBeenCalled();
  });

  it("does not take a song someone skipped at once for a failure", () => {
    const queue = fakeQueue();
    const track = song();
    events.emit("playerStart", queue, track);
    vi.advanceTimersByTime(300);
    events.emit("playerSkip", queue, track, "MANUAL", "");
    events.emit("playerFinish", queue, track);

    expect(recorded().map((e) => e.event)).toEqual(["start", "skip"]);
    expect(told).not.toHaveBeenCalled();
  });
});
