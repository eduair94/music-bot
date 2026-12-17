import { describe, expect, it } from "vitest";
import {
  abandonMatch,
  applyLaunchPick,
  backToLobby,
  beginLoading,
  canAnswer,
  changeSetup,
  closeEarly,
  createRoom,
  effectiveHost,
  failLoading,
  joinRoom,
  MAX_PLAYERS,
  mergeSetup,
  type MatchSecret,
  type RoomState,
  type StoredAnswer,
  scoreAnswer,
  SCORING,
  startMatch,
  step,
  TIMING,
} from "./engine";
import type { RoundQuestion } from "./types";
import { buildView } from "./view";

const T0 = 1_000_000;
const ALICE = "100000000000000001";
const BOB = "100000000000000002";

function must<T>(result: { ok: true; state: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result.state;
}

function quizQuestions(n: number): RoundQuestion[] {
  return Array.from({ length: n }, (_, i) => ({ kind: "quiz", ask: "song", choices: [`a${i}`, `b${i}`, `c${i}`, `d${i}`] }));
}

function secretFor(n: number, correct = 2): MatchSecret {
  return {
    correct: Array.from({ length: n }, () => correct),
    reveals: Array.from({ length: n }, (_, i) => ({ kind: "quiz", correct, song: { title: `Song ${i}`, artist: "Artist", cover: null } })),
  };
}

function roomWithTwo(): RoomState {
  let room = createRoom({ instanceId: "i-123456", guildId: "200000000000000000", channelId: "300000000000000000", now: T0 });
  room = must(joinRoom(room, { id: ALICE, name: "Alice", avatar: null }, T0));
  room = must(joinRoom(room, { id: BOB, name: "Bob", avatar: null }, T0 + 10));
  return room;
}

const both = new Set([ALICE, BOB]);

function playing(rounds = 3): RoomState {
  const loading = must(beginLoading(roomWithTwo(), ALICE, both, T0 + 100));
  return startMatch(loading, { id: "m1", questions: quizQuestions(rounds) }, T0 + 200);
}

describe("lobby", () => {
  it("makes the first player the host and hands over when they leave", () => {
    const room = roomWithTwo();
    expect(room.hostId).toBe(ALICE);
    expect(effectiveHost(room, both)).toBe(ALICE);
    expect(effectiveHost(room, new Set([BOB]))).toBe(BOB);
  });

  it("only lets the host change the setup, and validates every field", () => {
    const room = roomWithTwo();
    expect(changeSetup(room, BOB, { game: "lyrics" }, both, T0).ok).toBe(false);
    expect(changeSetup(room, ALICE, { game: "chess" }, both, T0)).toEqual({ ok: false, error: "bad_setup" });
    expect(changeSetup(room, ALICE, { quiz: { rounds: 99 } }, both, T0)).toEqual({ ok: false, error: "bad_setup" });
    expect(changeSetup(room, ALICE, { higherlower: { market: "zz" } }, both, T0)).toEqual({ ok: false, error: "bad_setup" });
    const next = must(changeSetup(room, ALICE, { game: "higherlower", higherlower: { market: "br", rounds: 5 } }, both, T0));
    expect(next.setup.game).toBe("higherlower");
    expect(next.setup.higherlower).toEqual({ market: "br", rounds: 5 });
    expect(next.setup.touched).toBe(true);
    expect(next.v).toBeGreaterThan(room.v);
  });

  it("keeps other games' picks when one game changes", () => {
    const base = createRoom({ instanceId: "i-123456", guildId: null, channelId: "3", now: T0 }).setup;
    const next = mergeSetup(base, { lyrics: { genre: "rock" } });
    expect(next?.lyrics.genre).toBe("rock");
    expect(next?.quiz).toEqual(base.quiz);
  });

  it("applies a /game pick only to an untouched lobby", () => {
    const room = roomWithTwo();
    expect(applyLaunchPick(room, "lyrics", T0).setup.game).toBe("lyrics");
    expect(applyLaunchPick(room, "nope", T0)).toBe(room);
    const touched = must(changeSetup(room, ALICE, { game: "quiz" }, both, T0));
    expect(applyLaunchPick(touched, "lyrics", T0).setup.game).toBe("quiz");
  });

  it("caps the room at MAX_PLAYERS", () => {
    let room = createRoom({ instanceId: "i-123456", guildId: null, channelId: "3", now: T0 });
    for (let i = 0; i < MAX_PLAYERS; i++) room = must(joinRoom(room, { id: `dev-${i + 1}`, name: `P${i}`, avatar: null }, T0));
    expect(joinRoom(room, { id: "dev-999", name: "Late", avatar: null }, T0)).toEqual({ ok: false, error: "room_full" });
  });

  it("returns a failed load to the lobby with a notice, also by timeout", () => {
    const loading = must(beginLoading(roomWithTwo(), ALICE, both, T0));
    expect(failLoading(loading, "no_songs", T0 + 5)).toMatchObject({ phase: "lobby", notice: "no_songs" });
    expect(step(loading, T0 + TIMING.loadingTimeoutMs - 1)).toBeNull();
    expect(step(loading, T0 + TIMING.loadingTimeoutMs)).toMatchObject({ phase: "lobby", notice: "load_failed" });
  });
});

describe("scoring", () => {
  it("pays 500 plus up to 500 for speed, and a streak bonus from the third", () => {
    const window = { opensAt: 0, closesAt: 10_000 };
    expect(scoreAnswer({ correct: false, at: 0, streak: 0, ...window })).toBe(0);
    expect(scoreAnswer({ correct: true, at: 0, streak: 1, ...window })).toBe(SCORING.base + SCORING.speed);
    expect(scoreAnswer({ correct: true, at: 5000, streak: 1, ...window })).toBe(750);
    expect(scoreAnswer({ correct: true, at: 10_000, streak: 1, ...window })).toBe(SCORING.base);
    expect(scoreAnswer({ correct: true, at: 10_000, streak: 3, ...window })).toBe(SCORING.base + SCORING.streakBonus);
  });
});

describe("a match", () => {
  it("runs countdown → open → reveal → next round → final on deadlines", () => {
    let room = playing(2);
    const match = room.match!;
    expect(match.stage).toBe("countdown");
    expect(match.opensAt).toBe(T0 + 200 + TIMING.firstCountdownMs);
    expect(step(room, match.opensAt - 1)).toBeNull();

    room = step(room, match.opensAt)!;
    expect(room.match!.stage).toBe("open");
    // A due reveal waits for the answers.
    expect(step(room, room.match!.closesAt)).toBeNull();

    const secret = secretFor(2);
    room = step(room, room.match!.closesAt, { secret, answers: { [ALICE]: { choice: 2, at: room.match!.opensAt + 1000 }, [BOB]: { choice: 0, at: room.match!.opensAt } } })!;
    expect(room.match!.stage).toBe("reveal");
    expect(room.match!.outcomes![ALICE]).toMatchObject({ correct: true, choice: 2 });
    expect(room.match!.outcomes![BOB]).toMatchObject({ correct: false, points: 0 });
    expect(room.match!.scores[ALICE].points).toBeGreaterThan(SCORING.base);

    room = step(room, room.match!.stageEndsAt)!;
    expect(room.match).toMatchObject({ round: 1, stage: "countdown", outcomes: null });
    expect(room.match!.opensAt - room.match!.stageEndsAt).toBe(0);

    room = step(room, room.match!.opensAt)!;
    room = step(room, room.match!.closesAt, { secret, answers: {} })!;
    room = step(room, room.match!.stageEndsAt)!;
    expect(room.phase).toBe("final");
    expect(room.match!.finishedAt).not.toBeNull();
  });

  it("refuses answers outside the open window, wrong rounds and bad choices", () => {
    let room = playing(2);
    expect(canAnswer(room, ALICE, 0, 1, room.match!.opensAt - 1)).toBe("closed");
    room = step(room, room.match!.opensAt)!;
    const { opensAt, closesAt } = room.match!;
    expect(canAnswer(room, ALICE, 0, 1, opensAt + 1)).toBeNull();
    expect(canAnswer(room, ALICE, 1, 1, opensAt + 1)).toBe("closed");
    expect(canAnswer(room, ALICE, 0, 4, opensAt + 1)).toBe("bad_choice");
    expect(canAnswer(room, "dev-77", 0, 1, opensAt + 1)).toBe("not_in_room");
    expect(canAnswer(room, ALICE, 0, 1, closesAt + TIMING.answerGraceMs)).toBeNull();
    expect(canAnswer(room, ALICE, 0, 1, closesAt + TIMING.answerGraceMs + 1)).toBe("closed");
  });

  it("closes a round early when asked, and resets streaks on silence", () => {
    let room = playing(4);
    const secret = secretFor(4);
    for (let r = 0; r < 3; r++) {
      room = step(room, room.match!.opensAt)!;
      room = closeEarly(room, room.match!.opensAt + 10);
      expect(room.match!.stageEndsAt).toBe(room.match!.opensAt + 10);
      const answers: Record<string, StoredAnswer> = r < 2 ? { [ALICE]: { choice: 2, at: room.match!.opensAt } } : {};
      room = step(room, room.match!.stageEndsAt, { secret, answers })!;
      room = step(room, room.match!.stageEndsAt)!;
    }
    expect(room.match!.scores[ALICE]).toMatchObject({ correct: 2, streak: 0, bestStreak: 2 });
  });

  it("goes back to the lobby when the host asks or the answers are lost", () => {
    const room = playing(2);
    expect(backToLobby(room, BOB, both, T0)).toEqual({ ok: false, error: "not_host" });
    expect(must(backToLobby(room, ALICE, both, T0))).toMatchObject({ phase: "lobby", match: null });
    expect(abandonMatch(room, "match_lost", T0)).toMatchObject({ phase: "lobby", notice: "match_lost" });
  });

  it("lets a late joiner play from zero", () => {
    const room = must(joinRoom(playing(2), { id: "dev-5", name: "Late", avatar: null }, T0 + 300));
    expect(room.match!.scores["dev-5"]).toEqual({ points: 0, correct: 0, streak: 0, bestStreak: 0 });
  });
});

describe("what players see", () => {
  const ctx = (answers = {}) => ({ viewerId: BOB, active: both, answers, now: T0 });

  it("never shows a round's answer or others' choices before the reveal", () => {
    let room = playing(2);
    room = step(room, room.match!.opensAt)!;
    const answers = { [ALICE]: { choice: 2, at: room.match!.opensAt + 5 } };
    const open = buildView(room, ctx(answers));
    expect(open.match!.reveal).toBeNull();
    expect(open.match!.outcomes).toBeNull();
    expect(open.match!.answered).toEqual([ALICE]);
    expect(open.match!.mine).toBeNull();
    expect(JSON.stringify(open)).not.toContain("Song 0");

    room = step(room, room.match!.closesAt, { secret: secretFor(2), answers })!;
    const revealed = buildView(room, ctx());
    expect(revealed.match!.reveal).toMatchObject({ kind: "quiz", correct: 2 });
    expect(revealed.match!.outcomes![ALICE].choice).toBe(2);
    expect(revealed.match!.answered).toEqual([]);
  });

  it("shows the viewer their own pick while the round is open", () => {
    let room = playing(2);
    room = step(room, room.match!.opensAt)!;
    const view = buildView(room, ctx({ [BOB]: { choice: 1, at: room.match!.opensAt } }));
    expect(view.match!.mine).toBe(1);
  });

  it("marks who is here and picks the host among them", () => {
    const view = buildView(roomWithTwo(), { viewerId: BOB, active: new Set([BOB]), answers: {}, now: T0 });
    expect(view.hostId).toBe(BOB);
    expect(view.players.map((p) => [p.id, p.active])).toEqual([
      [ALICE, false],
      [BOB, true],
    ]);
  });
});
