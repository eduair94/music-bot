import { QueueRepeatMode } from "discord-player";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAutoplayNext } from "../../services/autoplay";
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
