import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

// A helper bot plays the song: the main bot's reply says when it takes long to load, as /play's own does (slowStart.test.ts).

const fleet = vi.hoisted(() => ({ answer: {} as any, state: null as any }));
vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/fleet", async (original) => ({
  ...(await original<object>()),
  fleetEnabled: () => true,
  chooseInstance: () => ({ kind: "instance", instance: 2 }),
  configuredInstances: () => []
}));
vi.mock("../../shared/services/redis", async (original) => ({
  ...(await original<object>()),
  isRedisAvailable: async () => true,
  setPlaybackState: vi.fn(async () => undefined),
  getInstancePlaybackState: vi.fn(async () => {
    if (fleet.state instanceof Error) throw fleet.state;
    return fleet.state;
  })
}));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));
vi.mock("../../services/fleet/bus", () => ({ sendToInstance: vi.fn(async () => fleet.answer) }));

import { QueueRepeatMode } from "discord-player";
import { dispatchPlay } from "../../services/fleet/dispatcher";
import { buildLiveState } from "../../services/fleet/playbackState";
import { DashboardSyncService } from "../../services/dashboardSync";
import { getInstancePlaybackState, setPlaybackState } from "../../shared/services/redis";
import { SLOW_START_MS } from "../../utils/slowStart";

const NOTE = en.play.slowStart;
let interaction: any;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(getInstancePlaybackState).mockClear();
  fleet.answer = { status: "completed", message: "Now playing: Song", data: { track: "t1", position: 0, added: 1 } };
  fleet.state = { loading: "t1" };
  const guild = { id: "g1", members: { me: { voice: { channelId: null } }, cache: { has: () => false } } };
  interaction = {
    guild,
    guildId: "g1",
    channelId: "c1",
    user: { id: "u1", username: "ana" },
    member: { voice: { channel: { id: "voiceB" }, channelId: "voiceB" } },
    deferred: true,
    replied: false,
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
});
afterEach(() => void vi.useRealTimers());

const texts = () => interaction.editReply.mock.calls.map(([body]: any[]) => body.content as string);
const ask = (extra: object = {}) => dispatchPlay({ interaction, query: "song", ...extra });

describe("a song a helper bot takes long to start", () => {
  it("is said to be loading in the reply, until that bot plays it", async () => {
    expect(await ask()).toBe(true);
    const answered = texts().at(-1);
    expect(answered).toContain("Now playing: Song");
    expect(answered).not.toContain(NOTE);
    await vi.advanceTimersByTimeAsync(SLOW_START_MS);
    expect(texts().at(-1)).toBe(`${answered}\n-# ⏳ ${NOTE}`);
    expect(getInstancePlaybackState).toHaveBeenLastCalledWith("g1", 2);

    const before = texts().length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(texts()).toHaveLength(before);
    fleet.state = { loading: undefined };
    await vi.advanceTimersByTimeAsync(1_000);
    expect(texts().at(-1)).toBe(answered);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["that bot left", () => (fleet.state = null)],
    ["another song's turn came", () => (fleet.state = { loading: "t2" })],
    ["its state cannot be read", () => (fleet.state = new Error("redis down"))]
  ])("takes the note back when %s", async (_why, change) => {
    await ask();
    const answered = texts().at(-1);
    await vi.advanceTimersByTimeAsync(SLOW_START_MS);
    change();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(texts().at(-1)).toBe(answered);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["the song waits behind one that loads", () => (fleet.state = { loading: "another" })],
    ["the song was refused", () => (fleet.answer = { status: "failed", message: "Nothing found" })],
    ["that bot still runs an older version", () => (fleet.answer = { status: "completed", message: "Now playing: Song", data: { position: 0 } })]
  ])("says nothing when %s", async (_why, change) => {
    change();
    await ask();
    const said = texts().length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(texts()).toHaveLength(said);
  });

  it("never goes over the answer about a later song", async () => {
    await ask();
    fleet.answer = { status: "completed", message: "Added: Second", data: { track: "t2", position: 1, added: 1 } };
    await ask();
    const said = texts().length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(texts()).toHaveLength(said);
    expect(texts().at(-1)).toContain("Second");
  });

  it("leaves a private follow-up as it is", async () => {
    await ask({ followUp: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(interaction.followUp).toHaveBeenCalledOnce();
    expect(interaction.editReply).not.toHaveBeenCalled();
  });
});

describe("the state a bot publishes", () => {
  const track: any = { id: "t1", title: "Song", author: "Artist", url: "https://youtu.be/abc", durationMS: 1000, duration: "0:01" };
  const queue = (metadata: object, over: object = {}): any => ({
    guild: { id: "g1" },
    metadata,
    currentTrack: track,
    deleted: false,
    repeatMode: QueueRepeatMode.OFF,
    tracks: { size: 0, toArray: () => [] },
    filters: { ffmpeg: { filters: [], getFiltersEnabled: () => [] } },
    node: { isPlaying: () => false, isPaused: () => false, volume: 100, getTimestamp: () => null },
    ...over
  });

  it("names the song that loads, and none once it plays or in a guessing game", () => {
    expect(buildLiveState(queue({})).loading).toBe("t1");
    expect(buildLiveState(queue({ openTrack: { track, startedAt: 1 } })).loading).toBeUndefined();
    expect(buildLiveState(queue({ endedEarly: track })).loading).toBeUndefined();
    expect(buildLiveState(queue({ guessGame: true })).loading).toBeUndefined();
    expect(buildLiveState(queue({}, { currentTrack: null })).loading).toBeUndefined();
  });

  it("does not name a song that just ended: the player tells of the end before it lets go of the song", async () => {
    vi.mocked(setPlaybackState).mockClear();
    const sync = DashboardSyncService.getInstance() as any;
    const ended = queue({});
    const told = sync.updatePlaybackState(ended);
    ended.currentTrack = null;
    await told;
    expect(vi.mocked(setPlaybackState).mock.calls.map(([, , state]) => (state as any).loading)).toEqual([undefined]);

    const left = queue({});
    const leaving = sync.updatePlaybackState(left);
    left.deleted = true;
    await leaving;
    expect(setPlaybackState).toHaveBeenCalledOnce();
  });
});
