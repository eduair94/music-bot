/**
 * Shapes of the games Activity shared by its server (lib/activity/*, api/activity)
 * and its client (components/games). Nothing secret lives in these types: the
 * answer of a round reaches the client only inside `RoundReveal`, once revealed.
 */
import type { GameId, QuizAsk } from "../../../../shared/activityGames";
import type { GenreKey } from "../../../../shared/previewPools";

export type { GameId, QuizAsk };

export interface QuizSetup {
  genre: GenreKey;
  ask: QuizAsk;
  rounds: number;
}

export interface HigherLowerSetup {
  /** Spotify chart market (lib/activity/games/markets.ts). */
  market: string;
  rounds: number;
}

export interface LyricsSetup {
  genre: GenreKey;
  rounds: number;
}

/** The lobby's choices, one block per game, so switching games keeps each one's picks. */
export interface RoomSetup {
  game: GameId;
  quiz: QuizSetup;
  higherlower: HigherLowerSetup;
  lyrics: LyricsSetup;
  /** Someone changed the setup by hand: a /game pick no longer overrides it. */
  touched: boolean;
}

export interface Player {
  id: string;
  name: string;
  /** Discord avatar hash, or null for the default avatar. */
  avatar: string | null;
  joinedAt: number;
}

/** A song shown on screen: everything here is safe to show (a cover goes through the media proxy). */
export interface SongCard {
  title: string;
  artist: string;
  cover: string | null;
}

/** A round as players see it while they answer. */
export type RoundQuestion =
  | {
      kind: "quiz";
      ask: "song" | "artist";
      /** Four answers; the preview plays from the room's audio route. */
      choices: string[];
    }
  | {
      kind: "higherlower";
      /** The known song and its streams. */
      a: SongCard & { streams: number };
      /** The song to judge; its streams are the answer. */
      b: SongCard;
      market: string;
    }
  | {
      kind: "lyrics";
      song: SongCard;
      /** The lines before the gap, in order. */
      before: string[];
      /** Four candidate next lines. */
      choices: string[];
    };

/** What a round's answer was, sent once the round is revealed. */
export type RoundReveal =
  | { kind: "quiz"; correct: number; song: SongCard }
  | { kind: "higherlower"; correct: number; streams: number }
  | { kind: "lyrics"; correct: number };

/** Higher or Lower answers: index 0 = higher, 1 = lower. */
export const HIGHER = 0;
export const LOWER = 1;

export interface PlayerScore {
  points: number;
  correct: number;
  streak: number;
  bestStreak: number;
}

/** One player's answer in a revealed round. */
export interface RoundOutcome {
  choice: number;
  correct: boolean;
  points: number;
  /** Milliseconds from the round opening to the answer. */
  ms: number;
}

export type RoundStage = "countdown" | "open" | "reveal";

export type RoomPhase = "lobby" | "loading" | "playing" | "final";

/** The room as a client sees it (built by lib/activity/view.ts). */
export interface RoomView {
  v: number;
  /** Server clock when this view was built (ms since epoch), to sync timers. */
  now: number;
  instanceId: string;
  inGuild: boolean;
  phase: RoomPhase;
  hostId: string | null;
  players: Array<Player & { active: boolean }>;
  setup: RoomSetup;
  /** A one-off message for the lobby ("the songs could not be loaded"). */
  notice: string | null;
  match: MatchView | null;
}

export interface MatchView {
  id: string;
  game: GameId;
  setup: QuizSetup | HigherLowerSetup | LyricsSetup;
  total: number;
  /** 0-based. */
  round: number;
  stage: RoundStage;
  stageEndsAt: number;
  opensAt: number;
  closesAt: number;
  question: RoundQuestion;
  reveal: RoundReveal | null;
  /** Who answered this round (not what), while it is open. */
  answered: string[];
  /** Everyone's answer, once revealed. */
  outcomes: Record<string, RoundOutcome> | null;
  /** The viewer's own answer this round, if any. */
  mine: number | null;
  scores: Record<string, PlayerScore>;
  /** Best first: points, correct answers, then who joined first. */
  ranking: string[];
}

/** A lobby change: any field of any game (engine.ts mergeSetup checks each one). */
export interface SetupPatch {
  game?: GameId;
  quiz?: Partial<QuizSetup>;
  higherlower?: Partial<HigherLowerSetup>;
  lyrics?: Partial<LyricsSetup>;
}

/** Client → server actions on a room. */
export type RoomAction =
  | { type: "setup"; setup: SetupPatch }
  | { type: "start" }
  | { type: "answer"; round: number; choice: number }
  | { type: "lobby" };
