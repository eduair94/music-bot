import { describe, expect, it } from "vitest";
import {
  castVote,
  CLOSE_BEFORE_END_MS,
  clampLiveSeconds,
  LIVE_SECONDS_DEFAULT,
  MIN_OPEN_MS,
  partyShouldOpen,
  pickWinner,
  recheckMs,
  roundLengthMs,
  tally
} from "../../services/partyVoteLogic";

describe("roundLengthMs", () => {
  it("closes the vote 20 s before the song ends", () => {
    expect(roundLengthMs({ durationMs: 200_000, positionMs: 30_000, liveSeconds: 120 })).toBe(200_000 - 30_000 - CLOSE_BEFORE_END_MS);
  });

  it("refuses a song too close to its end to leave time to vote", () => {
    const tooLate = CLOSE_BEFORE_END_MS + MIN_OPEN_MS - 1;
    expect(roundLengthMs({ durationMs: 200_000, positionMs: 200_000 - tooLate, liveSeconds: 120 })).toBeNull();
    expect(roundLengthMs({ durationMs: 30_000, positionMs: 0, liveSeconds: 120 })).toBeNull();
  });

  it("keeps a live stream's vote open for the server's live time", () => {
    expect(roundLengthMs({ durationMs: 0, positionMs: 90_000, liveSeconds: 45 })).toBe(45_000);
  });
});

describe("clampLiveSeconds", () => {
  it("defaults and clamps the live vote time", () => {
    expect(clampLiveSeconds(undefined)).toBe(LIVE_SECONDS_DEFAULT);
    expect(clampLiveSeconds(5)).toBe(30);
    expect(clampLiveSeconds(10_000)).toBe(600);
    expect(clampLiveSeconds(90)).toBe(90);
  });
});

describe("recheckMs", () => {
  const base = { durationMs: 200_000, now: 1_000_000, hardDeadline: 1_000_000 + 600_000 };

  it("closes when the song is at its last 20 s", () => {
    expect(recheckMs({ ...base, positionMs: 180_500, paused: false })).toBeNull();
  });

  it("waits again when the song was paused or sought back", () => {
    expect(recheckMs({ ...base, positionMs: 100_000, paused: false })).toBe(80_000);
    expect(recheckMs({ ...base, positionMs: 180_500, paused: true })).toBe(15_000);
  });

  it("never waits past the hard deadline", () => {
    expect(recheckMs({ ...base, positionMs: 0, paused: true, hardDeadline: base.now + 2_000 })).toBe(2_000);
    expect(recheckMs({ ...base, positionMs: 0, paused: true, hardDeadline: base.now })).toBeNull();
  });

  it("closes a live stream's vote on time", () => {
    expect(recheckMs({ ...base, durationMs: 0, positionMs: 5_000, paused: false })).toBeNull();
  });
});

describe("castVote", () => {
  it("records a first vote, a change and a repeat", () => {
    const votes = new Map<string, number>();
    expect(castVote(votes, "u1", 0)).toBe("new");
    expect(castVote(votes, "u1", 2)).toBe("changed");
    expect(castVote(votes, "u1", 2)).toBe("same");
    expect(votes.get("u1")).toBe(2);
    expect(votes.size).toBe(1);
  });
});

describe("tally", () => {
  it("counts one vote per member, only from members still listening", () => {
    const votes = new Map([
      ["a", 1],
      ["b", 1],
      ["c", 0],
      ["gone", 2]
    ]);
    expect(tally(votes, 3, (id) => id !== "gone")).toEqual([1, 2, 0]);
    expect(tally(votes, 3)).toEqual([1, 2, 1]);
  });

  it("ignores votes for candidates that do not exist", () => {
    expect(tally(new Map([["a", 7]]), 2)).toEqual([0, 0]);
  });
});

describe("pickWinner", () => {
  it("picks the most voted song", () => {
    expect(pickWinner([1, 3, 2], [true, true, true])).toBe(1);
  });

  it("breaks a tie by queue order: the earlier candidate wins", () => {
    expect(pickWinner([2, 2, 1], [true, true, true])).toBe(0);
    expect(pickWinner([0, 2, 2], [true, true, true])).toBe(1);
  });

  it("skips songs that left the queue meanwhile", () => {
    expect(pickWinner([3, 2, 0], [false, true, true])).toBe(1);
  });

  it("has no winner without votes", () => {
    expect(pickWinner([0, 0, 0], [true, true, true])).toBeNull();
    expect(pickWinner([4], [false])).toBeNull();
  });
});

describe("partyShouldOpen", () => {
  const on = { enabled: true, listeners: 2, guessGame: false, resumed: false, roundOpen: false, looping: false };

  it("opens a vote for each song while two or more people listen", () => {
    expect(partyShouldOpen(on)).toBe(true);
    expect(partyShouldOpen({ ...on, listeners: 1 })).toBe(false);
  });

  it("stays quiet when the mode is off, during a game, for a resumed song or with a vote already open", () => {
    expect(partyShouldOpen({ ...on, enabled: false })).toBe(false);
    expect(partyShouldOpen({ ...on, guessGame: true })).toBe(false);
    expect(partyShouldOpen({ ...on, resumed: true })).toBe(false);
    expect(partyShouldOpen({ ...on, roundOpen: true })).toBe(false);
  });

  it("stays quiet while the song loops: there is no next song to vote on", () => {
    expect(partyShouldOpen({ ...on, looping: true })).toBe(false);
  });
});
