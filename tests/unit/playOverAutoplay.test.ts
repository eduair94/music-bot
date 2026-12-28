import { QueueRepeatMode } from "discord-player";
import { beforeEach, describe, expect, it, vi } from "vitest";

const canUse = vi.hoisted(() => vi.fn());
const hasRound = vi.hoisted(() => vi.fn());
vi.mock("../../utils/permissions", () => ({ canUse }));
vi.mock("../../services/partyVote", () => ({ hasRound }));

import { markChosen, playPrevious } from "../../services/autoplay";
import { playOverAutoplay } from "../../utils/playOverAutoplay";

const member = { id: "u1" } as never;
const pick = (id: string): any => ({
  id,
  metadata: { autoplay: true },
  setMetadata(metadata: unknown) {
    this.metadata = metadata;
  }
});
/** An autoplay song somebody picked since: a vote's winner, a jump to it. */
const chosen = (id: string) => {
  const track = pick(id);
  markChosen(track);
  return track;
};
const asked = (id: string) => ({ id, metadata: {} });

/** An autoplay song playing, with `waiting` behind it. */
function session(waiting: any[], over: Record<string, any> = {}) {
  const { node, ...rest } = over;
  const queue: any = {
    deleted: false,
    guild: { id: "g1" },
    metadata: { autoplay: true },
    repeatMode: QueueRepeatMode.OFF,
    currentTrack: pick("playing"),
    tracks: { toArray: () => [...waiting] },
    removeTrack: vi.fn((track: any) => waiting.splice(waiting.indexOf(track), 1)),
    isTransitioning: () => false,
    node: { isPlaying: () => true, isPaused: () => false, tasksQueue: { size: 0 }, skip: vi.fn(), ...node },
    ...rest
  };
  const ask = (track: any) => playOverAutoplay(member, { queue, track, position: waiting.indexOf(track) + 1 } as never);
  return { queue, waiting, ask };
}

beforeEach(() => {
  canUse.mockReset().mockResolvedValue({ ok: true });
  hasRound.mockReset().mockReturnValue(false);
});

describe("a song asked for while autoplay plays", () => {
  it("starts at once, and the songs autoplay had lined up ahead are dropped", async () => {
    const song = asked("song");
    const { queue, waiting, ask } = session([pick("p1"), pick("p2"), song]);

    expect(await ask(song)).toBe(true);
    expect(waiting).toEqual([song]);
    expect(queue.node.skip).toHaveBeenCalledTimes(1);
    expect(canUse).toHaveBeenCalledWith(member, "skip");
  });

  it("keeps the rest of a playlist behind its first song", async () => {
    const [first, second] = [asked("s1"), asked("s2")];
    const { waiting, ask } = session([pick("p1"), first, second]);

    expect(await ask(first)).toBe(true);
    expect(waiting).toEqual([first, second]);
  });

  it("does nothing when the song already started", async () => {
    const { queue } = session([]);
    expect(await playOverAutoplay(member, { queue, track: asked("song"), position: 0 } as never)).toBe(false);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it.each([
    ["someone's song is playing", { currentTrack: asked("theirs") }],
    ["the song the room voted for is playing", { currentTrack: chosen("winner") }],
    ["a radio plays", { metadata: { autoplay: true, radio: { kind: "ai" } } }],
    ["a guess-the-song game runs", { metadata: { guessGame: true } }],
    ["the bot plays along with someone", { metadata: { follow: { userId: "u2" } } }],
    ["the song is on repeat", { repeatMode: QueueRepeatMode.TRACK }],
    ["the queue is over", { deleted: true }],
    ["the player is between two songs, or paused", { node: { isPlaying: () => false } }],
    ["an effect is being applied", { isTransitioning: () => true }],
    ["a replay after a seek is pending", { node: { tasksQueue: { size: 1 } } }]
  ])("waits its turn when %s", async (_case, over) => {
    const song = asked("song");
    const { queue, waiting, ask } = session([pick("p1"), song], over);

    expect(await ask(song)).toBe(false);
    expect(waiting).toHaveLength(2);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("waits behind a song somebody else asked for", async () => {
    const song = asked("song");
    const { queue, waiting, ask } = session([pick("p1"), asked("theirs"), song]);

    expect(await ask(song)).toBe(false);
    expect(waiting).toHaveLength(3);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("waits behind the song the room voted to hear next", async () => {
    const song = asked("song");
    const { queue, waiting, ask } = session([chosen("winner"), song]);

    expect(await ask(song)).toBe(false);
    expect(waiting).toHaveLength(2);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("leaves alone an autoplay song somebody went back to", async () => {
    const song = asked("song");
    const { queue, ask } = session([song]);
    const before = pick("before");
    queue.history = { previousTrack: before, previous: async () => void (queue.currentTrack = before) };
    await playPrevious(queue);

    expect(await ask(song)).toBe(false);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it.each([
    ["the member may not skip", () => canUse.mockResolvedValue({ ok: false })],
    ["a party vote is open", () => hasRound.mockReturnValue(true)]
  ])("waits its turn when %s", async (_case, arrange) => {
    arrange();
    const song = asked("song");
    const { queue, waiting, ask } = session([pick("p1"), song]);

    expect(await ask(song)).toBe(false);
    expect(waiting).toHaveLength(2);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("does not skip the song itself when it starts while the permission is checked", async () => {
    const song = asked("song");
    const { queue, waiting, ask } = session([song]);
    canUse.mockImplementation(async () => {
      queue.currentTrack = song;
      waiting.length = 0;
      return { ok: true };
    });

    expect(await ask(song)).toBe(false);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("leaves the next autoplay song alone when it started while the permission was checked", async () => {
    const song = asked("song");
    const { queue, ask } = session([pick("p1"), song]);
    canUse.mockImplementation(async () => {
      queue.currentTrack = pick("p1");
      return { ok: true };
    });

    expect(await ask(song)).toBe(false);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });
});
