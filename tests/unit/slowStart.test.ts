import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

// A song asked for that takes long to load: /play's own reply says so. The real reply flow over a faked player and Discord.

vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn(async () => false) }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ isVoiceChannelAllowed: async () => true, getSettings: async () => ({ maxQueueSize: 50 }) }) }
}));
vi.mock("../../utils/permissions", () => ({
  canUse: vi.fn(async () => ({ ok: true })),
  denialMessage: () => "denied",
  permissionConfigFor: vi.fn(async () => ({})),
  isRequesterOf: () => false
}));
vi.mock("../../shared/permissions", async (original) => ({ ...(await original<object>()), isChannelAllowedForInstance: () => true }));
vi.mock("../../utils/audioSettings", () => ({
  getPlaybackSettings: vi.fn(async () => ({ quality: { bitrate: 128 }, identity: { displayName: "Bypass" } })),
  getQualityBadge: () => null
}));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn(async () => false), premiumFeaturesOf: vi.fn(async () => new Set()) }));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { runPlay } from "../../utils/playFlow";
import { SLOW_START_MS } from "../../utils/slowStart";

const service = DiscordPlayerService.getInstance();
/** The song makes its first sound, as the player's own listener notes it. */
const starts = () => (result.queue.metadata.openTrack = { track: result.track });
let result: any;
let interaction: any;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(service, "isInitialized").mockReturnValue(true);
  vi.spyOn(service, "getQueue").mockReturnValue(null);
  result = {
    track: { id: "t", title: "Song", author: "Artist", url: "https://youtu.be/abc", durationMS: 200_000, thumbnail: null },
    queue: { deleted: false, size: 0, tracks: { size: 0, at: () => undefined }, metadata: {} },
    searchResult: { tracks: [{}] },
    playlist: null,
    added: 1,
    position: 0
  };
  result.queue.currentTrack = result.track;
  vi.spyOn(service, "play").mockImplementation(async () => result);
  const guild: any = { id: "g1", members: { me: { id: "bot", voice: { channel: null } } }, systemChannel: null };
  const user = { id: "u1", bot: false };
  interaction = {
    guild,
    guildId: "g1",
    createdTimestamp: Date.now(),
    user,
    member: { id: "u1", user, voice: { channel: { id: "vc1", name: "Music", guild, permissionsFor: () => ({ has: () => true }) } } },
    channel: { id: "t1", client: { user: { id: "bot" } } },
    deferred: false,
    replied: false,
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => void (interaction.deferred = true)),
    editReply: vi.fn(async () => undefined)
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const replies = () => interaction.editReply.mock.calls.map(([payload]: any[]) => JSON.stringify(payload.components.map((c: any) => c.toJSON())));
const NOTE = en.play.slowStart;

/** Asks for the song and waits until its reply says it is loading. */
async function loadingReply(): Promise<void> {
  await runPlay({ interaction, query: "song" });
  await vi.advanceTimersByTimeAsync(SLOW_START_MS);
  expect(replies().at(-1)).toContain(NOTE);
}

describe("a song that takes long to start", () => {
  it("is said to be loading, until it starts", async () => {
    await loadingReply();
    expect(replies()).toHaveLength(2);
    expect(replies()[0]).not.toContain(NOTE);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(replies()).toHaveLength(2);
    starts();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(replies()).toHaveLength(3);
    expect(replies()[2]).toBe(replies()[0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["is stopped and the bot leaves", () => (result.queue.deleted = true)],
    ["is stopped on a server the bot stays in, or fails", () => (result.queue.currentTrack = null)],
    ["is skipped before the player let go of it", () => (result.queue.metadata.endedEarly = result.track)]
  ])("takes the note back when the song %s", async (_how, ends) => {
    await loadingReply();
    ends();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(replies()).toHaveLength(3);
    expect(replies()[2]).toBe(replies()[0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops saying it after a minute", async () => {
    await loadingReply();
    await vi.advanceTimersByTimeAsync(56_000);
    expect(replies()).toHaveLength(3);
    expect(replies()[2]).not.toContain(NOTE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is said for a song put over the one playing (/playnow)", async () => {
    result.position = 1;
    await loadingReply();
  });

  it("leaves the reply alone when the song started in time, was stopped before, or waits in line", async () => {
    await runPlay({ interaction, query: "song" });
    starts();
    await vi.advanceTimersByTimeAsync(60_000);
    for (const currentTrack of [null, { id: "another" }]) {
      result.queue = { ...result.queue, metadata: {}, currentTrack };
      await runPlay({ interaction, query: "song" });
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(replies()).toHaveLength(3);
  });

  it("never comes back over a later answer: the second song picked in /search", async () => {
    const first = result;
    await runPlay({ interaction, query: "song", followUp: true });
    result = { ...first, track: { ...first.track, id: "second", title: "Second" }, position: 1 };
    await runPlay({ interaction, query: "second", followUp: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(replies()).toHaveLength(2);
    expect(replies()[1]).toContain("Second");
  });

  it("says nothing over the reply of a radio or a collection", async () => {
    await runPlay({ interaction, query: "song", local: true });
    await runPlay({ interaction, query: "song", radio: { kind: "song", label: "x", startedBy: "u1" } as any });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(replies()).toHaveLength(2);
  });
});
