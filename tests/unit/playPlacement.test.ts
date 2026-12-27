import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Where play() puts songs in a running queue (the Founder priority queue,
// /playnext), checked against the queue as it is when the songs arrive, not
// as it was before the search: a lookup can take seconds, and the song
// playing then may have ended.

const settings = vi.hoisted(() => ({ maxSongDuration: 0, preventDuplicates: false }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => settings, isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));
vi.mock("../../utils/playFlow", () => ({ listenersElsewhere: () => null }));
const bridge = vi.hoisted(() => ({ link: vi.fn(async () => null as unknown), podcast: vi.fn(async () => null as string | null) }));
vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: (...args: unknown[]) => bridge.link(...args),
  spotifyPodcastQuery: (...args: unknown[]) => bridge.podcast(...args)
}));

import { DiscordPlayerService, PLAYER_OPTIONS } from "../../services/discordPlayer";

type Song = { title: string; url: string; durationMS: number; metadata: unknown; requestedBy: { id: string } | null; setMetadata(m: unknown): void };

const song = (title: string, by = "founder", seconds = 200): Song => {
  const t: Song = {
    title,
    url: `https://www.youtube.com/watch?v=${title}`,
    durationMS: seconds * 1000,
    metadata: null,
    requestedBy: { id: by },
    setMetadata: (m) => (t.metadata = m)
  };
  return t;
};

/** A guild queue that records where songs go; `playing` is whether a song is on. */
function fakeQueue(waiting: Song[], playing = true) {
  const tracks = [...waiting];
  const state = { playing, loading: false };
  const now = song("now", "other");
  return {
    state,
    deleted: false,
    metadata: { audioBitrate: 999 },
    get currentTrack() {
      return state.playing ? now : null;
    },
    node: { isPlaying: () => state.playing },
    // Between two songs the queue names the next one while its stream loads, and nothing plays yet.
    isPlaying: () => state.playing && !state.loading,
    tracks: {
      toArray: () => tracks,
      some: (test: (t: Song) => boolean) => tracks.some(test),
      get size() {
        return tracks.length;
      }
    },
    titles: () => tracks.map((t) => t.title),
    repeatMode: 0,
    removeTrack: vi.fn((track: Song) => void tracks.splice(tracks.indexOf(track), 1)),
    insertTrack: vi.fn((track: Song, index: number) => void tracks.splice(index, 0, track)),
    addTrack: vi.fn((list: Song | Song[]) => void tracks.push(...(Array.isArray(list) ? list : [list])))
  };
}

const service = DiscordPlayerService.getInstance() as unknown as {
  player: unknown;
  play: DiscordPlayerService["play"];
  moveTo: DiscordPlayerService["moveTo"];
  listYouTubePlaylist: DiscordPlayerService["listYouTubePlaylist"];
};
const voice = { id: "vc1", guild: { id: "g1" } } as never;
const text = { client: { user: { id: "bot" } } } as never;
const founder = { id: "founder" } as never;

function fakeResult(tracks: Song[], playlist: unknown = null) {
  const result = {
    tracks,
    playlist,
    isEmpty: () => tracks.length === 0,
    setTracks: (next: Song[]) => ((result.tracks = next), result),
    setPlaylist: () => result
  };
  return result;
}

/** A player whose search answers `found` (after `during` ran) and whose play() starts or appends. */
function usePlayer(queue: ReturnType<typeof fakeQueue> | null, found: ReturnType<typeof fakeResult>, during = () => {}) {
  const play = vi.fn(async (_channel: unknown, what: { tracks?: Song[] } | Song) => {
    const tracks = "tracks" in what && what.tracks ? what.tracks : [what as Song];
    return { track: tracks[0], queue: queue ?? fakeQueue([], true), searchResult: fakeResult(tracks) };
  });
  service.player = {
    extractors: { store: { size: 1 }, get: () => null },
    nodes: { get: () => queue },
    search: vi.fn(async () => {
      during();
      return found;
    }),
    play
  };
  return play;
}

beforeEach(() => {
  settings.maxSongDuration = 0;
  settings.preventDuplicates = false;
  bridge.link.mockResolvedValue(null);
  bridge.podcast.mockResolvedValue(null);
});

afterEach(() => {
  service.player = null;
  vi.restoreAllMocks();
});

describe("placing songs in the running queue", () => {
  it("starts the song normally when the queue went quiet during the lookup, instead of hiding it in an idle queue", async () => {
    const queue = fakeQueue([], true);
    const play = usePlayer(queue, fakeResult([song("s1")]), () => (queue.state.playing = false));

    const result = await service.play(voice, "some song", text, 128, 100, { next: true, requestedBy: founder });

    expect(queue.insertTrack).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
    expect(result!.position).toBe(0);
  });

  it("names the end of the line for an append when the queue still plays", async () => {
    const queue = fakeQueue([song("a", "other"), song("b", "other")]);
    const play = usePlayer(queue, fakeResult([song("s1", "other")]));

    const result = await service.play(voice, "some song", text, 128, 100, { requestedBy: { id: "other" } as never });

    expect(play).toHaveBeenCalledTimes(1);
    expect(result!.position).toBe(3);
  });

  it("puts only the first 10 of a Founder's playlist ahead; the rest go in at the end like anyone's", async () => {
    const queue = fakeQueue([song("a", "other"), song("b", "other")]);
    const list = Array.from({ length: 12 }, (_, i) => song(`s${i + 1}`));
    const play = usePlayer(queue, fakeResult(list, { title: "Big list" }));

    const result = await service.play(voice, "https://www.youtube.com/watch?v=x&list=RDx", text, 128, 100, { priority: true, requestedBy: founder });

    expect(play).not.toHaveBeenCalled();
    expect(queue.titles()).toEqual(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "a", "b", "s11", "s12"]);
    expect(list.slice(0, 10).every((t) => (t.metadata as { priority?: boolean })?.priority)).toBe(true);
    expect(list.slice(10).some((t) => t.metadata)).toBe(false);
    expect(result!.position).toBe(1);
  });

  it("queues a Founder's add in the plain line once 10 of their songs already wait ahead", async () => {
    const mine = Array.from({ length: 10 }, (_, i) => {
      const t = song(`p${i}`);
      t.metadata = { priority: true };
      return t;
    });
    const queue = fakeQueue([...mine, song("a", "other")]);
    const added = song("late");
    const play = usePlayer(queue, fakeResult([added]));

    const result = await service.play(voice, "some song", text, 128, 100, { priority: true, requestedBy: founder });

    expect(queue.insertTrack).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
    expect(added.metadata).toBeNull();
    expect(result!.position).toBe(12);
  });
});

describe("a playlist that does not all fit", () => {
  const entry = (id: string, duration: number) => ({ id, title: id, duration, uploader: "u" });

  it("is not reported as cut short when the extra songs were the ones over the length limit", async () => {
    settings.maxSongDuration = 300;
    usePlayer(null, fakeResult([]));
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({ title: "Mix", entries: [entry("aaaaaaaaaaa", 200), entry("bbbbbbbbbbb", 900), entry("ccccccccccc", 200)] });

    const result = await service.play(voice, "https://www.youtube.com/playlist?list=PL1", text, 128, 2);

    expect(result!.added).toBe(2);
    expect(result!.overflow).toBeUndefined();
  });

  it("is reported when playable songs were left out", async () => {
    usePlayer(null, fakeResult([]));
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({ title: "Mix", entries: [entry("aaaaaaaaaaa", 200), entry("bbbbbbbbbbb", 200), entry("ccccccccccc", 200)] });

    const result = await service.play(voice, "https://www.youtube.com/playlist?list=PL1", text, 128, 2);

    expect(result!.added).toBe(2);
    expect(result!.overflow).toEqual({ total: null });
  });

  it("counts a linked playlist (Spotify, Apple Music, Deezer) after the length filter too", async () => {
    settings.maxSongDuration = 300;
    usePlayer(null, fakeResult([]));
    const tune = (title: string, durationSec: number) => ({ title, artist: "x", durationSec });
    bridge.link.mockResolvedValue({ kind: "collection", title: "List", thumbnail: null, songs: [tune("a", 200), tune("b", 900), tune("c", 200)] });

    const result = await service.play(voice, "https://open.spotify.com/playlist/1", text, 128, 2);

    expect(result!.added).toBe(2);
    expect(result!.overflow).toBeUndefined();
  });
});

describe("a link the service refused to show", () => {
  it("is refused with the service's reason, before any search or join (a private Spotify playlist)", async () => {
    const play = usePlayer(null, fakeResult([song("unrelated")]));
    bridge.link.mockResolvedValue({ kind: "refused", reason: "spotifyPrivate" });

    await expect(service.play(voice, "https://open.spotify.com/playlist/46A0f1BwLuFXxsoNRe49sO", text, 128, 100, { requestedBy: founder })).rejects.toMatchObject({
      code: "noResults",
      detail: { reason: "spotifyPrivate" }
    });
    expect(play).not.toHaveBeenCalled();
  });
});

describe("the player's query cache", () => {
  it("is off: a cached link hands every request the same Track, so one add's marks and requester would show on another's", () => {
    expect(PLAYER_OPTIONS).toMatchObject({ queryCache: null, skipFFmpeg: false });
  });
});

describe("a Spotify podcast link", () => {
  it("is played from the show's own feed by the podcast extractor, not searched for on YouTube", async () => {
    usePlayer(null, fakeResult([song("episode")]));
    const { PODCAST_EXTRACTOR_ID, podcastQuery } = await import("../../services/sourceQueries");
    const feedQuery = podcastQuery({ show: "Julian Dorey Daily", episode: "John Kiriakou UNLOADS on Hunting Terrorists" });
    bridge.podcast.mockResolvedValue(feedQuery);

    await service.play(voice, "https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk?si=1e55fb574f3e4e48", text, 128, 100, { requestedBy: founder });

    expect(bridge.podcast).toHaveBeenCalledWith("https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk?si=1e55fb574f3e4e48");
    expect(bridge.link).toHaveBeenCalledWith(feedQuery, expect.any(Number));
    const search = (service.player as { search: ReturnType<typeof vi.fn> }).search;
    expect(search).toHaveBeenCalledWith(feedQuery, expect.objectContaining({ searchEngine: `ext:${PODCAST_EXTRACTOR_ID}` }));
  });
});

describe("a song asked for while autoplay's next pick waits", () => {
  const PICK = "aaaaaaaaaaa";
  const pick = (metadata: unknown = { autoplay: true }) => {
    const t = song(PICK, "bot");
    t.metadata = metadata;
    return t;
  };
  const ask = { requestedBy: { id: "ana" } as never };

  it("is next: the pick goes away, and may be picked again later", async () => {
    const queue = fakeQueue([pick()]);
    const seen = new Set([PICK]);
    Object.assign(queue.metadata, { autoplaySeen: seen });
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));

    const result = await service.play(voice, "some song", text, 128, 100, ask);

    expect(queue.titles()).toEqual([]);
    expect(play).toHaveBeenCalledTimes(1);
    expect(result!.position).toBe(1);
    expect(seen.has(PICK)).toBe(false);
  });

  it("keeps its place behind the songs other members asked for", async () => {
    const queue = fakeQueue([song("a", "other"), pick()]);
    usePlayer(queue, fakeResult([song("s1", "ana")]));

    const result = await service.play(voice, "some song", text, 128, 100, ask);

    expect(queue.titles()).toEqual(["a"]);
    expect(result!.position).toBe(2);
  });

  it("goes ahead of an AI radio's batch, which stays", async () => {
    const queue = fakeQueue([pick({ autoplay: true, aiRadio: true })]);
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));

    const result = await service.play(voice, "some song", text, 128, 100, ask);

    expect(play).not.toHaveBeenCalled();
    expect(queue.titles()).toEqual(["s1", PICK]);
    expect(result!.position).toBe(1);
  });

  it("leaves a looped queue whole: its songs are what the members chose to hear again", async () => {
    const queue = fakeQueue([pick()]);
    queue.repeatMode = 2; // QueueRepeatMode.QUEUE
    usePlayer(queue, fakeResult([song("s1", "ana")]));

    await service.play(voice, "some song", text, 128, 100, ask);

    expect(queue.removeTrack).not.toHaveBeenCalled();
  });

  it.each([
    ["on repeat", { repeatMode: 1 }], // QueueRepeatMode.TRACK
    ["being voted on", { metadata: { audioBitrate: 999, voting: true } }]
  ])("leaves the pick of a queue %s, behind the song asked for", async (_why, over) => {
    const queue = Object.assign(fakeQueue([pick()]), over);
    usePlayer(queue as never, fakeResult([song("s1", "ana")]));

    await service.play(voice, "some song", text, 128, 100, ask);

    expect(queue.titles()).toEqual(["s1", PICK]);
  });

  it("is a duplicate of a pick that stays because the queue loops", async () => {
    settings.preventDuplicates = true;
    const queue = fakeQueue([pick()]);
    queue.repeatMode = 2; // QueueRepeatMode.QUEUE
    usePlayer(queue, fakeResult([song(PICK, "ana")]));

    await expect(service.play(voice, "some song", text, 128, 100, ask)).rejects.toMatchObject({ code: "duplicate" });
    expect(queue.titles()).toEqual([PICK]);
  });

  it("is no duplicate of that pick", async () => {
    settings.preventDuplicates = true;
    const queue = fakeQueue([pick()]);
    usePlayer(queue, fakeResult([song(PICK, "ana")]));

    await expect(service.play(voice, "some song", text, 128, 100, ask)).resolves.toMatchObject({ position: 1 });
  });
});

describe("a song asked for while the one before it still loads", () => {
  it("waits behind it: the player would start both at once, and the last to load cuts the other off", async () => {
    const queue = fakeQueue([]);
    queue.state.loading = true;
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));

    const result = await service.play(voice, "some song", text, 128, 100, { requestedBy: { id: "ana" } as never });

    expect(play).not.toHaveBeenCalled();
    expect(queue.titles()).toEqual(["s1"]);
    expect(result!.position).toBe(1);
  });

  it.each([
    ["at the end", {}, ["w1", "w2", "s1"], 2],
    ["first", { next: true }, ["s1", "w1", "w2"], 0]
  ])("after a move to another channel, the songs that waited start again and the new one goes %s", async (_where, options, order, position) => {
    const queue = Object.assign(fakeQueue([song("w1", "ana"), song("w2", "ana")]), { connect: vi.fn(async () => {}), __current: song("left", "ana") });
    await service.moveTo(queue as never, voice);
    expect(queue.connect).toHaveBeenCalledWith(voice);
    expect(queue.__current).toBeNull();
    queue.state.playing = false;
    const start = vi.fn(async () => {});
    Object.assign(queue.node, { play: start });
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));

    const result = await service.play(voice, "some song", text, 128, 100, { requestedBy: { id: "ana" } as never, moved: true, ...options });

    expect(queue.titles()).toEqual(order);
    expect(result!.position).toBe(position);
    expect(start).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled(); // it would start a second song over the first in line
  });

  it("after a move with nothing waiting, the new song starts the normal way", async () => {
    const queue = fakeQueue([], false);
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));
    const result = await service.play(voice, "some song", text, 128, 100, { requestedBy: { id: "ana" } as never, moved: true });
    expect(play).toHaveBeenCalledTimes(1);
    expect(result!.position).toBe(0);
  });

  it("a song played next goes in the line while the same song loads again on repeat", async () => {
    const queue = fakeQueue([song("w1", "ana")]);
    queue.state.loading = true;
    Object.assign(queue.metadata, { currentTrack: queue.currentTrack }); // it started before, and is loading once more
    const play = usePlayer(queue, fakeResult([song("s1", "ana")]));
    await service.play(voice, "some song", text, 128, 100, { requestedBy: { id: "ana" } as never, next: true });
    expect(queue.titles()).toEqual(["s1", "w1"]);
    expect(play).not.toHaveBeenCalled();
  });
});
