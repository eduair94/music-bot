import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What a song start touches besides the counters under test.
vi.mock("../../services/growth/acquisition", async (original) => ({
  ...(await original<typeof import("../../services/growth/acquisition")>()),
  onFirstPlay: vi.fn(async () => undefined)
}));
vi.mock("../../services/growth/nudge", async (original) => ({
  ...(await original<typeof import("../../services/growth/nudge")>()),
  countSessionTrack: vi.fn(),
  endSession: vi.fn()
}));
vi.mock("../../services/tips/tips", async (original) => ({
  ...(await original<typeof import("../../services/tips/tips")>()),
  maybeTip: vi.fn(async () => undefined)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { GuildSettingsService } from "../../services/guildSettings";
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

function fakeQueue(metadata: Record<string, unknown> = {}, { paused = false }: { paused?: boolean } = {}): any {
  return {
    guild: { id: "g1" },
    metadata,
    tracks: { size: 0, at: () => undefined },
    node: { setPaused: vi.fn(), isPaused: () => paused, isPlaying: () => !paused, isIdle: () => false },
    channel: { members: { filter: () => ({ size: 1 }) } },
    deleted: false
  };
}

const recorded = () => record.mock.calls.map(([event]) => event as any);

describe("a song coming back after a restart", () => {
  beforeEach(() => {
    record.mockClear();
    songPlayed.mockClear();
    playtime.mockClear();
  });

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

    events.emit("playerStart", queue, track);
    events.emit("playerFinish", queue, track);

    expect(playtime).toHaveBeenCalledWith("g1", 143);
    expect(queue.metadata.resumed).toBeUndefined();

    // Looping: the same song starts over and is a play of its own.
    record.mockClear();
    events.emit("playerStart", queue, track);
    expect(recorded().map((e) => e.event)).toEqual(["start"]);
    expect(songPlayed).toHaveBeenCalledTimes(1);
  });

  it("leaves other songs counted as before", () => {
    const track = song();
    const other = song();
    const queue = fakeQueue({ resumed: { track: other, fromMs: 97_000, paused: true } });

    events.emit("playerStart", queue, track);
    events.emit("playerFinish", queue, track);

    expect(recorded().map((e) => e.event)).toEqual(["start", "finish"]);
    expect(songPlayed).toHaveBeenCalledWith("g1");
    expect(queue.node.setPaused).not.toHaveBeenCalled();
    expect(playtime).toHaveBeenCalledWith("g1", 240);
  });
});

describe("skipping a song", () => {
  beforeEach(() => record.mockClear());

  // A paused player never reaches the end of the song it was told to drop: the
  // skip would only happen once someone pressed resume.
  it("takes the pause off, so the next song starts now", () => {
    const queue = fakeQueue({}, { paused: true });

    events.emit("playerSkip", queue, song(), "MANUAL", "");

    expect(queue.node.setPaused).toHaveBeenCalledWith(false);
  });

  it("does the same in a guess-the-song game", () => {
    const queue = fakeQueue({ guessGame: true }, { paused: true });

    events.emit("playerSkip", queue, song(), "MANUAL", "");

    expect(queue.node.setPaused).toHaveBeenCalledWith(false);
    expect(record).not.toHaveBeenCalled();
  });

  it("leaves a playing queue alone", () => {
    const queue = fakeQueue();

    events.emit("playerSkip", queue, song(), "MANUAL", "");

    expect(queue.node.setPaused).not.toHaveBeenCalled();
    expect(recorded().map((e) => [e.event, e.reason])).toEqual([["skip", "MANUAL"]]);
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
    const { PlayHistoryService } = await import("../../services/playHistory");
    const { PlayHistory } = await import("../../models/PlayHistory");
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
