import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A song looked up for a queue without being queued (a /party vote
// nomination: it joins the queue only if it wins) answers to the same rules
// as /play: the "play" rule, the server's voice channels and this instance's
// channel scope, the queue size, the song length and duplicates.

const settings = vi.hoisted(() => ({ maxQueueSize: 3, maxSongDuration: 0, preventDuplicates: false } as Record<string, unknown>));
const rules = vi.hoisted(() => ({ verdict: { ok: true } as Record<string, unknown>, channelAllowed: true, instanceAllowed: true, longer: false }));

vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn(async () => false), servedByOtherInstance: async () => null }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ isVoiceChannelAllowed: async () => rules.channelAllowed, getSettings: async () => settings }) }
}));
vi.mock("../../utils/permissions", () => ({
  canUse: vi.fn(async () => rules.verdict),
  denialMessage: () => "🔒 denied",
  permissionConfigFor: vi.fn(async () => ({})),
  gate: vi.fn(async () => true),
  isRequesterOf: () => false
}));
vi.mock("../../shared/permissions", async (original) => ({ ...(await original<object>()), isChannelAllowedForInstance: () => rules.instanceAllowed }));
vi.mock("../../utils/premiumCheck", () => ({
  hasPremiumFeature: vi.fn(async () => rules.longer),
  premiumFeaturesOf: vi.fn(async () => new Set(rules.longer ? ["longer_songs"] : []))
}));
const bridge = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: async () => bridge.result
}));

import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import * as songMatch from "../../services/songMatch";
import { findSongFor, PlayRejection } from "../../utils/playFlow";

const service = DiscordPlayerService.getInstance() as unknown as { player: unknown; findSong: DiscordPlayerService["findSong"] };

const track = (title: string, durationMS = 200_000, url = `https://www.youtube.com/watch?v=${title.padEnd(11, "x")}`) => ({ id: title, title, url, durationMS });

function result(tracks: unknown[]) {
  return { tracks, playlist: null, isEmpty: () => tracks.length === 0 };
}

function queueOf(queued: unknown[] = [], current: unknown = track("Playing")): any {
  return { guild: { id: "g1" }, channel: { id: "vc1" }, deleted: false, currentTrack: current, tracks: { size: queued.length, some: (f: (t: unknown) => boolean) => queued.some(f) } };
}

const member: any = { id: "u1", user: { id: "u1", bot: false } };

beforeEach(() => {
  Object.assign(settings, { maxQueueSize: 3, maxSongDuration: 0, preventDuplicates: false });
  Object.assign(rules, { verdict: { ok: true }, channelAllowed: true, instanceAllowed: true, longer: false });
});

afterEach(() => {
  service.player = null;
  vi.restoreAllMocks();
});

describe("findSongFor (the rules of /play, for a song that is not queued yet)", () => {
  it("looks the song up for the queue, with the member's longer-songs perk", async () => {
    rules.longer = true;
    const found = track("Wanted");
    const findSong = vi.spyOn(DiscordPlayerService.getInstance(), "findSong").mockResolvedValue(found as never);
    const queue = queueOf();

    await expect(findSongFor(member, queue, "wanted")).resolves.toBe(found);
    expect(findSong).toHaveBeenCalledWith(queue, "wanted", { requestedBy: member.user, ignoreDurationLimit: true });
  });

  it("refuses without searching when the queue is full, the play rule denies, or the channel is not allowed", async () => {
    const findSong = vi.spyOn(DiscordPlayerService.getInstance(), "findSong");

    await expect(findSongFor(member, queueOf([1, 2, 3]), "x")).rejects.toMatchObject({ code: "queueFull" });
    rules.verdict = { ok: false, reason: "denied_role" };
    await expect(findSongFor(member, queueOf(), "x")).rejects.toBeInstanceOf(PlayRejection);
    rules.verdict = { ok: true };
    rules.channelAllowed = false;
    await expect(findSongFor(member, queueOf(), "x")).rejects.toMatchObject({ code: "channelNotAllowed" });
    rules.channelAllowed = true;
    rules.instanceAllowed = false;
    await expect(findSongFor(member, queueOf(), "x")).rejects.toMatchObject({ code: "channelNotAllowed" });

    expect(findSong).not.toHaveBeenCalled();
  });
});

describe("DiscordPlayerService.findSong", () => {
  function usePlayer(tracks: unknown[]) {
    const search = vi.fn(async () => result(tracks));
    service.player = { extractors: { store: { size: 1 } }, search };
    return search;
  }

  it("takes the first result of a YouTube search for words, and of the link itself for a link", async () => {
    const search = usePlayer([track("First"), track("Second")]);

    await expect(service.findSong(queueOf(), "some words", {})).resolves.toMatchObject({ title: "First" });
    expect(search).toHaveBeenLastCalledWith("some words", expect.objectContaining({ searchEngine: "youtubeSearch" }));
    await service.findSong(queueOf(), "https://www.youtube.com/watch?v=abcdefghijk", {});
    expect(search).toHaveBeenLastCalledWith("https://www.youtube.com/watch?v=abcdefghijk", expect.objectContaining({ searchEngine: "auto" }));
  });

  it("refuses a song over the server's length limit, unless the limit is lifted", async () => {
    settings.maxSongDuration = 60;
    usePlayer([track("Long", 300_000)]);

    await expect(service.findSong(queueOf(), "long", {})).rejects.toMatchObject({ code: "tooLong" });
    await expect(service.findSong(queueOf(), "long", { ignoreDurationLimit: true })).resolves.toMatchObject({ title: "Long" });
  });

  it("refuses a song already in the queue when the server prevents duplicates", async () => {
    settings.preventDuplicates = true;
    const queued = track("Queued");
    usePlayer([{ ...queued, id: "other" }]);

    await expect(service.findSong(queueOf([queued]), "queued", {})).rejects.toMatchObject({ code: "duplicate" });
  });

  it("says why a link gives nothing when the service told the bridge (a private Spotify playlist)", async () => {
    const search = usePlayer([track("Unrelated")]);
    bridge.result = { kind: "refused", reason: "spotifyPrivate" };
    try {
      await expect(service.findSong(queueOf(), "https://open.spotify.com/playlist/46A0f1BwLuFXxsoNRe49sO", {})).rejects.toMatchObject({
        code: "noResults",
        detail: { reason: "spotifyPrivate" }
      });
      expect(search).not.toHaveBeenCalled();
    } finally {
      bridge.result = null;
    }
  });

  it("says nothing was found", async () => {
    usePlayer([]);
    vi.spyOn(DiscordPlayerService.getInstance(), "listYouTubePlaylist").mockResolvedValue(null);
    vi.spyOn(songMatch, "songForWords").mockResolvedValue(null);

    await expect(service.findSong(queueOf(), "nothing", {})).rejects.toBeInstanceOf(PlayError);
  });
});
