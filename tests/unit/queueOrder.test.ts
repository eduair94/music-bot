import { describe, expect, it } from "vitest";
import {
  addAsked,
  clearPlacement,
  isPriorityTrack,
  markPlacement,
  placementOf,
  planFollowing,
  planPlacement,
  PRIORITY_SONGS_WAITING,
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

describe("planPlacement", () => {
  /** Waiting songs: "P" priority, "N" play-next, "-" plain; `by` = who added each (default "f", the Founder). */
  const waiting = (spec: string, by = "f".repeat(spec.length)) =>
    line(spec).map((metadata, i) => ({ metadata, requestedBy: { id: by[i] === "f" ? "founder" : "other" } }));

  it("play next goes to the front, whatever waits, and marks every song as play-next only", () => {
    expect(planPlacement(waiting("PP-"), 3, { next: true, priority: true, requesterId: "founder" })).toEqual({
      index: 0,
      marked: 3,
      placement: { playNext: true }
    });
  });

  it("a priority add goes behind the priority songs at the front", () => {
    expect(planPlacement(waiting("P--"), 1, { priority: true, requesterId: "founder" })).toEqual({
      index: 1,
      marked: 1,
      placement: { priority: true }
    });
  });

  it("a plain add has no index and no marks: it is appended", () => {
    expect(planPlacement(waiting("P--"), 5, { requesterId: "x" })).toEqual({ index: null, marked: 0, placement: {} });
  });

  it("puts at most 10 of one member's songs ahead at once: the first of a playlist, the rest go in plain", () => {
    expect(PRIORITY_SONGS_WAITING).toBe(10);
    expect(planPlacement([], 1000, { priority: true, requesterId: "founder" })).toMatchObject({ index: 0, marked: 10 });
  });

  it("counts the member's own priority songs still waiting toward the 10", () => {
    expect(planPlacement(waiting("PPPPPPP---"), 5, { priority: true, requesterId: "founder" })).toMatchObject({ index: 7, marked: 3 });
  });

  it("does not count other members' priority songs", () => {
    expect(planPlacement(waiting("PPPPPPPPPP-", "ooooooooooo"), 2, { priority: true, requesterId: "founder" })).toMatchObject({
      index: 10,
      marked: 2
    });
  });

  it("with 10 of the member's songs already ahead, a new add goes in plain at the end", () => {
    expect(planPlacement(waiting("PPPPPPPPPP-"), 4, { priority: true, requesterId: "founder" })).toEqual({
      index: null,
      marked: 0,
      placement: {}
    });
  });
});

describe("planFollowing", () => {
  const mine = (n: number) => Array.from({ length: n }, () => ({ metadata: { priority: true }, requestedBy: { id: "f" } }));

  it("keeps a play-next collection together and plain ones plain", () => {
    expect(planFollowing([], 40, { playNext: true }, "f")).toEqual({ index: 0, marked: 40, placement: { playNext: true } });
    expect(planFollowing([], 40, {}, "f")).toEqual({ index: null, marked: 0, placement: {} });
  });

  it("gives a Founder's collection priority up to the songs left of their 10", () => {
    expect(planFollowing(mine(1), 40, { priority: true }, "f")).toEqual({ index: 1, marked: 9, placement: { priority: true } });
    expect(planFollowing(mine(10), 40, { priority: true }, "f")).toEqual({ index: null, marked: 0, placement: {} });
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

describe("songs the bot chose by itself", () => {
  /** "-" asked for by a person, "A" autoplay's pick, "R" a song of an AI radio's batch. */
  const bots = (spec: string) => [...spec].map((c) => ({ metadata: c === "A" ? { autoplay: true } : c === "R" ? { autoplay: true, aiRadio: true } : null }));

  it("wait behind a song a person asks for, and behind the ones asked for before", () => {
    expect(planPlacement(bots("RR"), 1, {})).toEqual({ index: 0, marked: 1, placement: {} });
    expect(planPlacement(bots("--RR"), 2, {})).toEqual({ index: 2, marked: 2, placement: {} });
  });

  it("leave an add at the end when none wait at the back", () => {
    expect(planPlacement(bots("--"), 1, {}).index).toBeNull();
    // Somebody moved the bot's song ahead: it stays there.
    expect(planPlacement(bots("R-"), 1, {}).index).toBeNull();
  });

  it("wait behind the songs a Founder adds past their 10 priority ones", () => {
    const mine = Array.from({ length: PRIORITY_SONGS_WAITING }, () => ({ metadata: { priority: true }, requestedBy: { id: "founder" } }));
    expect(planPlacement([...mine, ...bots("-R")], 1, { priority: true, requesterId: "founder" })).toEqual({ index: 11, marked: 1, placement: {} });
  });

  it("wait behind the rest of a playlist too", () => {
    const tracks: { id: string; metadata: unknown }[] = [
      { id: "asked", metadata: null },
      { id: "radio", metadata: { autoplay: true, aiRadio: true } }
    ];
    const queue = {
      tracks: { toArray: () => [...tracks] },
      insertTrack: (track: never, index: number) => tracks.splice(index, 0, track),
      addTrack: (list: never[]) => tracks.push(...list)
    };
    addAsked(queue as never, [{ id: "s2" }, { id: "s3" }] as never);
    expect(tracks.map((t) => t.id)).toEqual(["asked", "s2", "s3", "radio"]);
  });
});
