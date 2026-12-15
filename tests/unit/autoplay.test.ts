import { QueueRepeatMode } from "discord-player";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAutoplayNext, findRelatedTracks } from "../../services/autoplay";
import { DiscordPlayerService } from "../../services/discordPlayer";

const service = DiscordPlayerService.getInstance();
const listing = vi.spyOn(service, "listYouTubePlaylist");
vi.spyOn(service, "getYouTubeExtractor").mockReturnValue(null as never);
vi.spyOn(service, "buildYouTubeTrack").mockImplementation(
  (entry) => ({ title: entry.title, url: `https://www.youtube.com/watch?v=${entry.id}`, setMetadata: vi.fn() }) as never
);

const mix = { entries: [{ id: "bbbbbbbbbbb", title: "Related song", duration: 200 }] };
const seed = { title: "Seed song", author: "Artist", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa" };

let guilds = 0;

/** A queue with autoplay on whose last song is playing (or, with `current: null`, already over). */
function fakeQueue({ current = seed as unknown }: { current?: unknown } = {}): any {
  const queued: unknown[] = [];
  const queue: any = {
    guild: { id: `g${++guilds}`, name: "Server" },
    metadata: { autoplay: true, currentTrack: seed },
    deleted: false,
    repeatMode: QueueRepeatMode.OFF,
    currentTrack: current,
    tracks: { get size() { return queued.length; }, toArray: () => queued },
    history: { tracks: { toArray: () => [] }, previousTrack: null },
    player: { client: { user: null } },
    addTrack: vi.fn((track: unknown) => queued.push(track)),
    node: { isPlaying: () => Boolean(queue.currentTrack), play: vi.fn(async () => undefined) }
  };
  return queue;
}

/** A mix listing the test answers when it chooses to. */
function slowListing(): (value: typeof mix | null) => void {
  let resolveListing: (value: typeof mix | null) => void = () => {
    throw new Error("the mix was not asked for yet");
  };
  listing.mockImplementationOnce(() => new Promise((resolve) => (resolveListing = resolve as never)) as never);
  return (value) => resolveListing(value);
}

describe("ensureAutoplayNext", () => {
  beforeEach(() => {
    listing.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("queues one related song behind the last one", async () => {
    listing.mockResolvedValue(mix as never);
    const queue = fakeQueue();

    const added = await ensureAutoplayNext(queue);

    expect(added?.title).toBe("Related song");
    expect(queue.addTrack).toHaveBeenCalledTimes(1);
    expect(queue.node.play).not.toHaveBeenCalled();
  });

  it("adds nothing while listen along follows a member's Spotify", async () => {
    listing.mockResolvedValue(mix as never);
    const queue = fakeQueue();
    queue.metadata.follow = { userId: "1" };

    expect(await ensureAutoplayNext(queue)).toBeNull();
    expect(listing).not.toHaveBeenCalled();
    expect(queue.addTrack).not.toHaveBeenCalled();
  });

  // The next song is looked up when a song starts. Skip that song at once and
  // the queue runs dry while the lookup is still out: whoever asks then must
  // hear what the lookup finds, not "nothing", or the panel says the queue
  // ended a moment before the next song starts.
  it("answers a second caller with the lookup that is already running", async () => {
    const answer = slowListing();
    const queue = fakeQueue();
    const first = ensureAutoplayNext(queue);
    await new Promise((r) => setTimeout(r, 5));
    queue.currentTrack = null;

    const second = ensureAutoplayNext(queue);
    answer(mix);

    expect((await second)?.title).toBe("Related song");
    expect(await first).toBe(await second);
    expect(listing).toHaveBeenCalledTimes(1);
    expect(queue.node.play).toHaveBeenCalledTimes(1);
  });

  it("starts the song itself when the queue ran dry during the lookup", async () => {
    listing.mockResolvedValue(mix as never);
    const queue = fakeQueue({ current: null });

    const added = await ensureAutoplayNext(queue);

    expect(added?.title).toBe("Related song");
    expect(queue.node.play).toHaveBeenCalledTimes(1);
  });

  it("does not report a song it could not start", async () => {
    listing.mockResolvedValue(mix as never);
    const queue = fakeQueue({ current: null });
    queue.node.play.mockRejectedValue(new Error("no voice connection"));

    expect(await ensureAutoplayNext(queue)).toBeNull();
  });

  // Stop on a 24/7 server turns autoplay off and keeps the session: a lookup
  // that was out at that moment must not start the music again.
  it("drops what it found when autoplay was turned off meanwhile", async () => {
    const answer = slowListing();
    const queue = fakeQueue({ current: null });
    const lookup = ensureAutoplayNext(queue);
    await new Promise((r) => setTimeout(r, 5));
    queue.metadata.autoplay = false;

    answer(mix);

    expect(await lookup).toBeNull();
    expect(queue.addTrack).not.toHaveBeenCalled();
    expect(queue.node.play).not.toHaveBeenCalled();
  });

  // /stop, then /play at once: a new session in the same server while the
  // old one's lookup is still out.
  it("looks up for a new session instead of waiting on the old session's lookup", async () => {
    const answerOld = slowListing();
    const old = fakeQueue();
    const stale = ensureAutoplayNext(old);
    await new Promise((r) => setTimeout(r, 5));
    old.deleted = true;
    const fresh = fakeQueue();
    fresh.guild = old.guild;
    listing.mockResolvedValueOnce(mix as never);

    const added = await ensureAutoplayNext(fresh);
    answerOld(mix);

    expect(added?.title).toBe("Related song");
    expect(fresh.addTrack).toHaveBeenCalledTimes(1);
    expect(await stale).toBeNull();
    expect(old.addTrack).not.toHaveBeenCalled();
  });

  it("adds no YouTube song after a radio station or a podcast episode", async () => {
    listing.mockResolvedValue(mix as never);
    // A search by title would find a video to seed a mix from.
    const search = vi.fn(async () => ({ tracks: [{ url: "https://www.youtube.com/watch?v=ccccccccccc" }] }));
    const player = vi.spyOn(service, "getPlayer").mockReturnValue({ search } as never);

    for (const url of ["bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf", "bypass-podcast:show=173001861&episode=abcdef012345"]) {
      const queue = fakeQueue({ current: { title: "Smooth Jazz Lounge", author: "", url } });
      expect(await ensureAutoplayNext(queue)).toBeNull();
      expect(queue.addTrack).not.toHaveBeenCalled();
    }
    expect(listing).not.toHaveBeenCalled();
    player.mockRestore();
  });

  it("finds nothing when the mix has no new song", async () => {
    listing.mockResolvedValue({ entries: [] } as never);

    expect(await ensureAutoplayNext(fakeQueue())).toBeNull();
  });

  it("looks again once the previous lookup is over", async () => {
    listing.mockResolvedValue({ entries: [] } as never);
    const queue = fakeQueue();
    await ensureAutoplayNext(queue);

    listing.mockResolvedValue(mix as never);

    expect((await ensureAutoplayNext(queue))?.title).toBe("Related song");
  });
});

describe("findRelatedTracks", () => {
  beforeEach(() => listing.mockReset());

  const entries = [
    { id: "aaaaaaaaaaa", title: "Seed song", duration: 200 },
    { id: "qqqqqqqqqqq", title: "Queued song", duration: 200 },
    { id: "ccccccccccc", title: "First related", duration: 200 },
    { id: "ddddddddddd", title: "Way too long", duration: 3600 },
    { id: "eeeeeeeeeee", title: "Second related", duration: 180 },
    { id: "fffffffffff", title: "Third related", duration: 240 }
  ];

  it("lists several fresh related songs, skipping what is playing, queued or out of length", async () => {
    listing.mockResolvedValue({ entries } as never);
    const queue = fakeQueue();
    queue.addTrack({ title: "Queued song", url: "https://www.youtube.com/watch?v=qqqqqqqqqqq" });
    queue.addTrack.mockClear();

    const found = await findRelatedTracks(queue, seed as never, 2);

    expect(found.map((t) => t.title)).toEqual(["First related", "Second related"]);
    expect(queue.addTrack).not.toHaveBeenCalled();
  });

  // A ballot's losers were never played: autoplay may still pick them later.
  it("does not mark what it lists as used by autoplay", async () => {
    listing.mockResolvedValue({ entries } as never);
    const queue = fakeQueue();

    await findRelatedTracks(queue, seed as never, 3);

    expect(queue.metadata.autoplaySeen?.has("ccccccccccc") ?? false).toBe(false);
  });

  it("finds nothing when the mix cannot be listed", async () => {
    listing.mockResolvedValue(null as never);

    expect(await findRelatedTracks(fakeQueue(), seed as never, 3)).toEqual([]);
  });
});
