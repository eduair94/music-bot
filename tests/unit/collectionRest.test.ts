import { describe, expect, it, vi } from "vitest";

// queueCollectionRest builds lazy queue tracks with the player and the YouTube extractor.
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => ({}), getYouTubeExtractor: () => ({ identifier: "yt" }) }) },
  isGuessGameQueue: () => false
}));
// The fleet dispatcher pulls in Mongo, Redis and discord.js services this test doesn't need.
vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn() }));
vi.mock("../../utils/playFlow", async (original) => ({ ...(await original<object>()), runPlay: vi.fn() }));
vi.mock("../../services/guildSettings", () => ({ GuildSettingsService: { getInstance: () => ({}) } }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn() }));

import { collectionFullNote, playQueryFor, queueCollectionRest, streamUrlFor, toQueueTrack } from "../../services/collectionPlayback";

/** A queue that records where tracks go (titles), and the marks each one was queued with. */
function fakeQueue(existing: string[]) {
  const tracks: any[] = existing.map((title) => ({ title }));
  return {
    tracks: { toArray: () => tracks, get size() { return tracks.length; } },
    titles: () => tracks.map((t) => t.title),
    insertTrack: (track: any, index: number) => tracks.splice(index, 0, track),
    addTrack: (list: any[]) => tracks.push(...list)
  };
}

const song = (title: string) => ({ title, author: "Artist", url: `https://www.youtube.com/watch?v=${title}`, duration: 200 });
const user = { id: "1", username: "u" } as any;
/** What the play pipeline answered for the collection's first song. */
const firstOf = (queue: ReturnType<typeof fakeQueue>, title: string | null, placement = {}, queueCap = 100) => ({
  queue: queue as any,
  track: (title ? queue.tracks.toArray().find((t) => t.title === title) : { title: "playing" }) as any,
  placement,
  queueCap
});

describe("queueCollectionRest", () => {
  it("puts the rest right behind the first song when it was queued next", () => {
    const queue = fakeQueue(["first", "old1", "old2"]);
    const { queued } = queueCollectionRest(firstOf(queue, "first", { playNext: true }), [song("a"), song("b")], user);
    expect(queued).toBe(2);
    expect(queue.titles()).toEqual(["first", "a", "b", "old1", "old2"]);
  });

  it("follows a Founder's first song ahead of the plain ones, as priority songs too", () => {
    const queue = fakeQueue(["p0", "first", "old1"]);
    queueCollectionRest(firstOf(queue, "first", { priority: true }), [song("a"), song("b")], user);
    expect(queue.titles()).toEqual(["p0", "first", "a", "b", "old1"]);
    expect(queue.tracks.toArray()[2].metadata).toMatchObject({ priority: true });
  });

  it.each([
    ["a Founder's", { priority: true }, { title: "p0", metadata: { priority: true } }, ["p0", "a", "b", "old1"]],
    ["a play-next", { playNext: true }, { title: "p0", metadata: { priority: true } }, ["a", "b", "p0", "old1"]]
  ])("keeps the place of %s collection whose first song started already", (_whose, placement, ahead, order) => {
    const queue = fakeQueue(["old1"]);
    queue.insertTrack(ahead, 0);
    queueCollectionRest(firstOf(queue, null, placement), [song("a"), song("b")], user);
    expect(queue.titles()).toEqual(order);
  });

  it("lets only 10 of a Founder's songs wait ahead: the collection's first ones, the rest go in at the end", () => {
    const founder = { id: "f1", username: "f" } as any;
    const queue = fakeQueue(["first", "old1"]);
    const first = queue.tracks.toArray()[0];
    first.metadata = { priority: true };
    first.requestedBy = founder;
    const rest = Array.from({ length: 12 }, (_, i) => song(`r${i + 1}`));

    expect(queueCollectionRest(firstOf(queue, "first", { priority: true }), rest, founder)).toEqual({ queued: 12, leftOut: 0 });

    // The first song is one of the 10: nine more go behind it.
    expect(queue.titles()).toEqual(["first", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "old1", "r10", "r11", "r12"]);
    expect(queue.tracks.toArray()[9].metadata).toMatchObject({ priority: true });
    expect(queue.tracks.toArray()[11].metadata ?? {}).not.toHaveProperty("priority");
  });

  it("appends the rest when the first song was appended or is playing", () => {
    const queue = fakeQueue(["old1", "first"]);
    queueCollectionRest(firstOf(queue, "first"), [song("a")], user);
    expect(queue.titles()).toEqual(["old1", "first", "a"]);
    queueCollectionRest(firstOf(queue, null), [song("b")], user);
    expect(queue.titles()).toEqual(["old1", "first", "a", "b"]);
  });

  it("never queues more than the room left under the member's limit, and says how many did not fit", () => {
    const queue = fakeQueue(["first"]);
    expect(queueCollectionRest(firstOf(queue, "first", {}, 3), [song("a"), song("b"), song("c")], user)).toEqual({ queued: 2, leftOut: 1 });
    expect(queueCollectionRest(firstOf(queue, "first", {}, 3), [song("d")], user)).toEqual({ queued: 0, leftOut: 1 });
    expect(queue.titles()).toEqual(["first", "a", "b"]);
  });
});

describe("collectionFullNote", () => {
  it("names how much of the collection fit, or nothing when it all did", () => {
    expect(collectionFullNote(120, 180, 500)).toBe("Added 120 of 300 songs: the queue is full (500 songs).");
    expect(collectionFullNote(12, 0, 500)).toBeNull();
  });
});

describe("collection track queries", () => {
  it("plays YouTube links as they are and searches anything else", () => {
    expect(playQueryFor(song("x"))).toBe("https://www.youtube.com/watch?v=x");
    const spotify = { title: "Song", author: "Band", url: "https://open.spotify.com/track/1" };
    expect(streamUrlFor(spotify)).toBe("ytsearch1:Band - Song audio");
    expect(playQueryFor(spotify)).toBe("Band - Song");
  });

  it("plays a saved station or podcast episode as itself, not a YouTube search for its name", () => {
    const station = { title: "Smooth Jazz Lounge", author: "jazz", url: "bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf" };
    const episode = { title: "Show 74", author: "Hardcore History", url: "bypass-podcast:show=173001861&episode=0123456789ab", duration: 14_480 };

    expect(playQueryFor(station)).toBe(station.url);
    expect(playQueryFor(episode)).toBe(episode.url);
    expect(toQueueTrack(station, user)).toMatchObject({ url: station.url, queryType: "bypassStation", source: "arbitrary", extractor: null });
    expect(toQueueTrack(episode, user)).toMatchObject({ url: episode.url, queryType: "bypassPodcast", source: "arbitrary" });
  });
});
