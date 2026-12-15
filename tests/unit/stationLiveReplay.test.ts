import { describe, expect, it, vi } from "vitest";
import { replayStationsLive } from "../../services/stations/liveReplay";

const station = { title: "Smooth Jazz Lounge", url: "bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf" };
const episode = { title: "Show 74", url: "bypass-podcast:show=173001861&episode=abcdef012345" };

function fakeQueue(current: unknown): any {
  const play = vi.fn(async () => undefined);
  return { currentTrack: current, node: { play }, original: play };
}

describe("replayStationsLive", () => {
  it("replays a live station from the live edge, not from how long it played", async () => {
    const queue = fakeQueue(station);
    replayStationsLive(queue);

    await queue.node.play(station, { seek: 95_000, transitionMode: true });

    expect(queue.original).toHaveBeenCalledWith(station, { seek: 0, transitionMode: true });
  });

  it("treats a replay with no track as the current one", async () => {
    const queue = fakeQueue(station);
    replayStationsLive(queue);

    await queue.node.play(undefined, { seek: 30_000 });

    expect(queue.original).toHaveBeenCalledWith(undefined, { seek: 0 });
  });

  it("keeps the seek of anything that is not a station", async () => {
    const queue = fakeQueue(episode);
    replayStationsLive(queue);

    await queue.node.play(episode, { seek: 600_000 });

    expect(queue.original).toHaveBeenCalledWith(episode, { seek: 600_000 });
  });

  it("wraps a queue once", async () => {
    const queue = fakeQueue(station);
    replayStationsLive(queue);
    const wrapped = queue.node.play;
    replayStationsLive(queue);

    expect(queue.node.play).toBe(wrapped);
    await queue.node.play(station, { seek: 1000 });
    expect(queue.original).toHaveBeenCalledTimes(1);
  });
});
