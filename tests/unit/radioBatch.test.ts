import { describe, expect, it, vi } from "vitest";

// startRadio builds lazy queue tracks with the player and the YouTube extractor.
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => ({}), getYouTubeExtractor: () => ({ identifier: "yt" }) }) },
  youTubeVideoId: () => null
}));
vi.mock("../../services/ai/aiAccess", () => ({ AI_RADIO_BATCH: 10, AI_REFILLS_DAILY: () => 1, consumeQuota: vi.fn() }));

import { startRadio } from "../../services/radio";

const track = (title: string, metadata: unknown = null): any => ({ title, metadata });

function fakeQueue(tracks: any[]): any {
  return {
    metadata: {},
    tracks: { toArray: () => [...tracks] },
    titles: () => tracks.map((t) => t.title),
    removeTrack: (gone: any) => tracks.splice(tracks.indexOf(gone), 1),
    insertTrack: (added: any, index: number) => tracks.splice(index, 0, added),
    addTrack: (list: any[]) => tracks.push(...list)
  };
}

describe("an AI radio started over an earlier one", () => {
  const pending = [{ title: "New 2", artist: "B" }, { title: "New 3", artist: "C" }] as never;
  const request = { kind: "ai", label: "rainy jazz", prompt: "rainy jazz", pending, startedBy: "u1" } as never;

  it("plays its own songs one after the other, before what the earlier one left", () => {
    const first = track("New 1");
    const queue = fakeQueue([first, track("Old 1", { autoplay: true, aiRadio: true }), track("Old 2", { autoplay: true, aiRadio: true })]);
    startRadio(queue, request, first, null);
    expect(queue.titles()).toEqual(["New 1", "New 2", "New 3", "Old 1", "Old 2"]);
  });

  it("replaces autoplay's pick and waits behind the songs members asked for", () => {
    const queue = fakeQueue([track("Asked"), track("Autoplay's pick", { autoplay: true })]);
    startRadio(queue, request, track("New 1"), null);
    expect(queue.titles()).toEqual(["Asked", "New 2", "New 3"]);
  });
});
