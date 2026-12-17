/**
 * The games Activity's rules as a pure state machine: no Redis, no network, no
 * clock of its own (every function takes `now`). lib/activity/store.ts keeps the
 * state in Redis and runs these under a lock; the tests drive them directly.
 *
 * A room belongs to one Activity instance (everyone in the channel who opened
 * it). It waits in the lobby, loads a match (the questions are built outside
 * the lock), plays it round by round and ends on the final ranking. Rounds move
 * on by deadlines stored in the state, so any request can advance a room and a
 * restart loses nothing: there is no timer to lose.
 */
import { GAME_IDS, QUIZ_ASKS, isGameId } from "../../../../shared/activityGames";
import { isGenreKey } from "../../../../shared/previewPools";
import { isMarket } from "./games/markets";
import type {
  GameId,
  HigherLowerSetup,
  LyricsSetup,
  Player,
  PlayerScore,
  QuizSetup,
  RoomPhase,
  RoomSetup,
  RoundOutcome,
  RoundQuestion,
  RoundReveal,
  RoundStage,
} from "./types";

export const MIN_ROUNDS = 3;
export const MAX_ROUNDS = 15;
export const DEFAULT_ROUNDS = 8;
/** A room keeps at most this many players (a voice channel holds 99; the screen doesn't). */
export const MAX_PLAYERS = 25;

export const TIMING = {
  /** Before the first round: time to read the game and unlock audio. */
  firstCountdownMs: 4000,
  countdownMs: 2500,
  openMs: { quiz: 20_000, higherlower: 12_000, lyrics: 20_000 } satisfies Record<GameId, number>,
  revealMs: 6000,
  /** An answer that left the client in time may land a little after the deadline. */
  answerGraceMs: 400,
  /** Loading longer than this failed (the process building it died): back to the lobby. */
  loadingTimeoutMs: 45_000,
} as const;

/** Points: 500 for a right answer, up to 500 more for speed, +100 from the third in a row. */
export const SCORING = { base: 500, speed: 500, streakFrom: 3, streakBonus: 100 } as const;

export interface MatchState {
  id: string;
  game: GameId;
  setup: QuizSetup | HigherLowerSetup | LyricsSetup;
  total: number;
  round: number;
  stage: RoundStage;
  stageEndsAt: number;
  opensAt: number;
  closesAt: number;
  questions: RoundQuestion[];
  /** Filled round by round as each is revealed. */
  reveals: Array<RoundReveal | null>;
  /** Answers of the round on reveal (null while it is open). */
  outcomes: Record<string, RoundOutcome> | null;
  scores: Record<string, PlayerScore>;
  finishedAt: number | null;
}

/** The answers of a match, kept apart from the room (store.ts) and read only to reveal a round. */
export interface MatchSecret {
  correct: number[];
  reveals: RoundReveal[];
  /** Quiz: the preview each round plays (served by the room's audio route, never linked). */
  audio?: AudioRef[];
}

/** A preview clip to fetch for a round (shared/guessLogic.ts PreviewTrack fields). */
export interface AudioRef {
  preview: string;
  source: "deezer" | "itunes";
  deezerId?: number;
}

/** A match ready to play: what players may see, and what they may not. */
export interface BuiltMatch {
  questions: RoundQuestion[];
  secret: MatchSecret;
}

export interface RoomState {
  v: number;
  instanceId: string;
  guildId: string | null;
  channelId: string;
  createdAt: number;
  updatedAt: number;
  hostId: string | null;
  players: Record<string, Player>;
  setup: RoomSetup;
  phase: RoomPhase;
  /** Lobby message code (games.notice.<code>), cleared by the next action. */
  notice: string | null;
  loadingSince: number | null;
  match: MatchState | null;
}

/** A stored answer: the choice and the server time it arrived. */
export interface StoredAnswer {
  choice: number;
  at: number;
}

export type Refusal =
  | "not_host"
  | "not_in_room"
  | "room_full"
  | "bad_setup"
  | "busy"
  | "no_match"
  | "closed"
  | "bad_choice";

export type Result<T> = { ok: true; state: T } | { ok: false; error: Refusal };

const ok = <T>(state: T): Result<T> => ({ ok: true, state });
const refuse = <T>(error: Refusal): Result<T> => ({ ok: false, error });

export function defaultSetup(): RoomSetup {
  return {
    game: "quiz",
    quiz: { genre: "top", ask: "song", rounds: DEFAULT_ROUNDS },
    higherlower: { market: "global", rounds: DEFAULT_ROUNDS },
    lyrics: { genre: "top", rounds: DEFAULT_ROUNDS },
    touched: false,
  };
}

export function createRoom(p: { instanceId: string; guildId: string | null; channelId: string; now: number }): RoomState {
  return {
    v: 1,
    instanceId: p.instanceId,
    guildId: p.guildId,
    channelId: p.channelId,
    createdAt: p.now,
    updatedAt: p.now,
    hostId: null,
    players: {},
    setup: defaultSetup(),
    phase: "lobby",
    notice: null,
    loadingSince: null,
    match: null,
  };
}

function touch(state: RoomState, now: number): RoomState {
  return { ...state, v: state.v + 1, updatedAt: now };
}

function emptyScore(): PlayerScore {
  return { points: 0, correct: 0, streak: 0, bestStreak: 0 };
}

/**
 * Who runs the lobby: the recorded host while they are here, otherwise the
 * player here who joined first. `active` = ids seen in the last seconds.
 */
export function effectiveHost(state: RoomState, active: ReadonlySet<string>): string | null {
  if (state.hostId && active.has(state.hostId)) return state.hostId;
  const here = Object.values(state.players)
    .filter((p) => active.has(p.id))
    .sort((a, b) => a.joinedAt - b.joinedAt);
  return here[0]?.id ?? state.hostId;
}

function asHost(state: RoomState, userId: string, active: ReadonlySet<string>): Result<RoomState> {
  if (!state.players[userId]) return refuse("not_in_room");
  if (effectiveHost(state, active) !== userId) return refuse("not_host");
  return ok(state.hostId === userId ? state : { ...state, hostId: userId });
}

/** Add a player, or refresh their name and avatar. A late joiner plays from 0 points. */
export function joinRoom(state: RoomState, player: Omit<Player, "joinedAt">, now: number): Result<RoomState> {
  const existing = state.players[player.id];
  if (!existing && Object.keys(state.players).length >= MAX_PLAYERS) return refuse("room_full");
  if (existing && existing.name === player.name && existing.avatar === player.avatar) return ok(state);
  const players = { ...state.players, [player.id]: { ...player, joinedAt: existing?.joinedAt ?? now } };
  let match = state.match;
  if (match && !match.scores[player.id]) match = { ...match, scores: { ...match.scores, [player.id]: emptyScore() } };
  return ok(touch({ ...state, players, match, hostId: state.hostId ?? player.id }, now));
}

function clampRounds(value: unknown, fallback: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= MIN_ROUNDS && value <= MAX_ROUNDS ? value : null;
}

/** A lobby change checked field by field; null when any field is not valid. */
export function mergeSetup(current: RoomSetup, patch: unknown): RoomSetup | null {
  if (!patch || typeof patch !== "object") return null;
  const p = patch as Record<string, unknown>;
  const next: RoomSetup = { ...current, touched: true };
  if (p.game !== undefined) {
    if (!isGameId(p.game)) return null;
    next.game = p.game;
  }
  const block = (key: GameId) => {
    const value = p[key];
    if (value === undefined) return {};
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  };
  const quiz = block("quiz");
  const hol = block("higherlower");
  const lyrics = block("lyrics");
  if (!quiz || !hol || !lyrics) return null;

  if (Object.keys(quiz).length) {
    const genre = quiz.genre ?? current.quiz.genre;
    const ask = quiz.ask ?? current.quiz.ask;
    const rounds = clampRounds(quiz.rounds, current.quiz.rounds);
    if (!isGenreKey(genre as string) || !(QUIZ_ASKS as readonly unknown[]).includes(ask) || rounds === null) return null;
    next.quiz = { genre: genre as QuizSetup["genre"], ask: ask as QuizSetup["ask"], rounds };
  }
  if (Object.keys(hol).length) {
    const market = hol.market ?? current.higherlower.market;
    const rounds = clampRounds(hol.rounds, current.higherlower.rounds);
    if (typeof market !== "string" || !isMarket(market) || rounds === null) return null;
    next.higherlower = { market, rounds };
  }
  if (Object.keys(lyrics).length) {
    const genre = lyrics.genre ?? current.lyrics.genre;
    const rounds = clampRounds(lyrics.rounds, current.lyrics.rounds);
    if (!isGenreKey(genre as string) || rounds === null) return null;
    next.lyrics = { genre: genre as LyricsSetup["genre"], rounds };
  }
  return next;
}

/** Host changes the lobby (also allowed on the final screen, before playing again). */
export function changeSetup(state: RoomState, userId: string, patch: unknown, active: ReadonlySet<string>, now: number): Result<RoomState> {
  const host = asHost(state, userId, active);
  if (!host.ok) return host;
  if (state.phase !== "lobby" && state.phase !== "final") return refuse("busy");
  const setup = mergeSetup(state.setup, patch);
  if (!setup) return refuse("bad_setup");
  return ok(touch({ ...host.state, setup, notice: null }, now));
}

/** The game a /game pick asked for, unless the lobby was already set by hand. */
export function applyLaunchPick(state: RoomState, game: unknown, now: number): RoomState {
  if (!isGameId(game) || state.phase !== "lobby" || state.setup.touched || state.setup.game === game) return state;
  return touch({ ...state, setup: { ...state.setup, game } }, now);
}

/** Host starts a match: the room shows "loading" while the questions are built. */
export function beginLoading(state: RoomState, userId: string, active: ReadonlySet<string>, now: number): Result<RoomState> {
  const host = asHost(state, userId, active);
  if (!host.ok) return host;
  if (state.phase !== "lobby" && state.phase !== "final") return refuse("busy");
  return ok(touch({ ...host.state, phase: "loading", loadingSince: now, notice: null, match: null }, now));
}

/** Loading failed: back to the lobby with a message. Ignored when the room moved on meanwhile. */
export function failLoading(state: RoomState, notice: string, now: number): RoomState {
  if (state.phase !== "loading") return state;
  return touch({ ...state, phase: "lobby", loadingSince: null, notice }, now);
}

/** The setup block of the game being started. */
export function setupOf(setup: RoomSetup, game: GameId = setup.game): QuizSetup | HigherLowerSetup | LyricsSetup {
  return setup[game];
}

/** Start the built match: round 1's countdown. Ignored unless the room is still loading. */
export function startMatch(state: RoomState, p: { id: string; questions: RoundQuestion[] }, now: number): RoomState {
  if (state.phase !== "loading" || !p.questions.length) return state;
  const game = state.setup.game;
  const scores: Record<string, PlayerScore> = {};
  for (const id of Object.keys(state.players)) scores[id] = emptyScore();
  const opensAt = now + TIMING.firstCountdownMs;
  const match: MatchState = {
    id: p.id,
    game,
    setup: { ...setupOf(state.setup) },
    total: p.questions.length,
    round: 0,
    stage: "countdown",
    stageEndsAt: opensAt,
    opensAt,
    closesAt: opensAt + TIMING.openMs[game],
    questions: p.questions,
    reveals: p.questions.map(() => null),
    outcomes: null,
    scores,
    finishedAt: null,
  };
  return touch({ ...state, phase: "playing", loadingSince: null, notice: null, match }, now);
}

/** Points for one answer (0 when wrong). `streak` = right answers in a row including this one. */
export function scoreAnswer(p: { correct: boolean; at: number; opensAt: number; closesAt: number; streak: number }): number {
  if (!p.correct) return 0;
  const window = Math.max(1, p.closesAt - p.opensAt);
  const left = Math.min(1, Math.max(0, 1 - (p.at - p.opensAt) / window));
  const bonus = p.streak >= SCORING.streakFrom ? SCORING.streakBonus : 0;
  return Math.round(SCORING.base + SCORING.speed * left) + bonus;
}

/** Whether an answer arriving `now` is in time for the open round. */
export function canAnswer(state: RoomState, userId: string, round: number, choice: number, now: number): Refusal | null {
  const match = state.match;
  if (state.phase !== "playing" || !match) return "no_match";
  if (!state.players[userId]) return "not_in_room";
  if (round !== match.round || match.stage !== "open") return "closed";
  if (now < match.opensAt || now > match.closesAt + TIMING.answerGraceMs) return "closed";
  const options = choiceCount(match.questions[round]);
  if (!Number.isInteger(choice) || choice < 0 || choice >= options) return "bad_choice";
  return null;
}

export function choiceCount(question: RoundQuestion): number {
  return question.kind === "higherlower" ? 2 : question.choices.length;
}

/** Everyone here answered: close the round now instead of waiting for the clock. */
export function closeEarly(state: RoomState, now: number): RoomState {
  const match = state.match;
  if (state.phase !== "playing" || !match || match.stage !== "open" || match.closesAt <= now) return state;
  return touch({ ...state, match: { ...match, closesAt: now, stageEndsAt: now } }, now);
}

/** The deadline of the room's current stage, or null when it waits for people. */
export function nextDeadline(state: RoomState): number | null {
  if (state.phase === "loading") return (state.loadingSince ?? state.updatedAt) + TIMING.loadingTimeoutMs;
  if (state.phase === "playing" && state.match) return state.match.stageEndsAt;
  return null;
}

/** What `step` needs to reveal the open round. */
export interface RevealInput {
  secret: MatchSecret;
  answers: Record<string, StoredAnswer>;
}

function reveal(state: RoomState, match: MatchState, input: RevealInput, now: number): RoomState {
  const correctChoice = input.secret.correct[match.round];
  const outcomes: Record<string, RoundOutcome> = {};
  const scores = { ...match.scores };
  for (const [userId, answer] of Object.entries(input.answers)) {
    if (!state.players[userId]) continue;
    const previous = scores[userId] ?? emptyScore();
    const correct = answer.choice === correctChoice;
    const streak = correct ? previous.streak + 1 : 0;
    const points = scoreAnswer({ correct, at: answer.at, opensAt: match.opensAt, closesAt: match.closesAt, streak });
    outcomes[userId] = { choice: answer.choice, correct, points, ms: Math.max(0, answer.at - match.opensAt) };
    scores[userId] = {
      points: previous.points + points,
      correct: previous.correct + (correct ? 1 : 0),
      streak,
      bestStreak: Math.max(previous.bestStreak, streak),
    };
  }
  // Silence breaks a streak too.
  for (const [userId, score] of Object.entries(scores)) {
    if (!outcomes[userId] && score.streak) scores[userId] = { ...score, streak: 0 };
  }
  const reveals = [...match.reveals];
  reveals[match.round] = input.secret.reveals[match.round] ?? null;
  return touch(
    { ...state, match: { ...match, stage: "reveal", stageEndsAt: now + TIMING.revealMs, outcomes, scores, reveals } },
    now,
  );
}

/**
 * Move the room one stage on if its deadline passed; null when nothing is due.
 * Revealing a round needs `input` (the answers and the secret); without it a
 * due reveal returns null so the caller can load them and call again.
 */
export function step(state: RoomState, now: number, input?: RevealInput): RoomState | null {
  if (state.phase === "loading") {
    const due = nextDeadline(state);
    return due !== null && now >= due ? failLoading(state, "load_failed", now) : null;
  }
  const match = state.match;
  if (state.phase !== "playing" || !match || now < match.stageEndsAt) return null;

  if (match.stage === "countdown") {
    return touch({ ...state, match: { ...match, stage: "open", stageEndsAt: match.closesAt } }, now);
  }
  if (match.stage === "open") return input ? reveal(state, match, input, now) : null;

  // Reveal over: the next round's countdown, or the end.
  const round = match.round + 1;
  if (round >= match.total) {
    return touch({ ...state, phase: "final", match: { ...match, finishedAt: now } }, now);
  }
  const opensAt = now + TIMING.countdownMs;
  return touch(
    {
      ...state,
      match: {
        ...match,
        round,
        stage: "countdown",
        stageEndsAt: opensAt,
        opensAt,
        closesAt: opensAt + TIMING.openMs[match.game],
        outcomes: null,
      },
    },
    now,
  );
}

/** A match that can't go on (its answers expired with Redis): back to the lobby with a message. */
export function abandonMatch(state: RoomState, notice: string, now: number): RoomState {
  if (state.phase !== "playing") return state;
  return touch({ ...state, phase: "lobby", match: null, notice }, now);
}

/** Host leaves the final screen (or abandons a match) for the lobby. */
export function backToLobby(state: RoomState, userId: string, active: ReadonlySet<string>, now: number): Result<RoomState> {
  const host = asHost(state, userId, active);
  if (!host.ok) return host;
  if (state.phase === "lobby") return ok(state);
  return ok(touch({ ...host.state, phase: "lobby", match: null, loadingSince: null, notice: null }, now));
}

/** Best first: points, right answers, then who joined first. */
export function ranking(state: Pick<RoomState, "players">, scores: Record<string, PlayerScore>): string[] {
  return Object.keys(scores)
    .filter((id) => state.players[id])
    .sort((a, b) => {
      const sa = scores[a];
      const sb = scores[b];
      return sb.points - sa.points || sb.correct - sa.correct || state.players[a].joinedAt - state.players[b].joinedAt;
    });
}

export { GAME_IDS };
