import { describe, expect, it } from "vitest";
import {
  clearPlacement,
  insertIndexFor,
  isPriorityTrack,
  markPlacement,
  placementOf,
  priorityInsertIndex
} from "../../utils/queueOrder";

/** A waiting song: "P" priority, "N" play-next, "-" a plain add. */
const line = (spec: string) => [...spec].map((c) => (c === "P" ? { priority: true } : c === "N" ? { playNext: true } : {}));

describe("priorityInsertIndex", () => {
  it("puts a priority song at the front when no other priority or play-next song waits", () => {
    expect(priorityInsertIndex([])).toBe(0);
    expect(priorityInsertIndex(line("---"))).toBe(0);
  });

  it("queues behind earlier priority songs: first in, first out among them", () => {
    expect(priorityInsertIndex(line("PP---"))).toBe(2);
  });

  it("never jumps a song someone asked to play next", () => {
    expect(priorityInsertIndex(line("N--"))).toBe(1);
    expect(priorityInsertIndex(line("NP--"))).toBe(2);
  });

  it("after a move or shuffle, still goes ahead of every plain song: only the run at the front counts", () => {
    // A priority song someone moved (or a shuffle put) among the plain ones waits where it was put.
    expect(priorityInsertIndex(line("P-P-"))).toBe(1);
    expect(priorityInsertIndex(line("--P"))).toBe(0);
  });

  it("goes to the end when every waiting song is priority or play-next", () => {
    expect(priorityInsertIndex(line("NPP"))).toBe(3);
  });

  it("reads songs without marks (autoplay picks, old tracks) as plain adds", () => {
    expect(priorityInsertIndex([null, undefined, {}])).toBe(0);
  });
});

describe("insertIndexFor", () => {
  const queue = (spec: string) => ({ tracks: { toArray: () => line(spec).map((metadata) => ({ metadata })) } });

  it("play next goes to the front, whatever waits", () => {
    expect(insertIndexFor(queue("PP-"), { next: true, priority: true })).toBe(0);
  });

  it("a priority add goes behind the priority songs", () => {
    expect(insertIndexFor(queue("P--"), { priority: true })).toBe(1);
  });

  it("a plain add has no index: it is appended", () => {
    expect(insertIndexFor(queue("P--"), {})).toBeNull();
  });
});

describe("track marks", () => {
  const track = (metadata: unknown = null) => {
    const t: any = { metadata, setMetadata: (m: unknown) => (t.metadata = m) };
    return t;
  };

  it("are kept on the track's metadata beside what is already there", () => {
    const t = track({ source: { uri: "spotify:track:1" } });
    markPlacement([t], { priority: true });
    expect(t.metadata).toEqual({ source: { uri: "spotify:track:1" }, priority: true });
    expect(placementOf(t)).toEqual({ priority: true, playNext: false });
    expect(isPriorityTrack(t)).toBe(true);
  });

  it("are not written when there is nothing to mark", () => {
    const t = track();
    markPlacement([t], { priority: false, playNext: false });
    expect(t.metadata).toBeNull();
  });

  it("are used up once the song starts (a looped queue re-adds it as a plain song)", () => {
    const t = track({ autoplay: true, priority: true, playNext: true });
    clearPlacement(t);
    expect(t.metadata).toEqual({ autoplay: true });
    expect(isPriorityTrack(t)).toBe(false);
  });
});
