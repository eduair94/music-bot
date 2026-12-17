/**
 * The music quiz: each round plays a song's preview and asks for its title or
 * its artist, four choices. Songs and decoys follow the bot's /guess rules
 * (shared/guessLogic.ts): different artists first, no decoy that shares the
 * song's title, answers of other rounds kept out of the decoys.
 */
import {
  artistKey,
  buildChoices,
  CHOICES_PER_ROUND,
  displayTitle,
  pickRoundTracks,
  type PreviewTrack,
  type Rng,
  shuffle,
} from "../../../../../shared/guessLogic";
import type { QuizAsk } from "../../../../../shared/activityGames";
import type { AudioRef, BuiltMatch } from "../engine";
import type { RoundQuestion, RoundReveal } from "../types";

/** Fewer songs than this can't give every round four distinct answers. */
export const MIN_POOL = 12;

/** The question of each round: "mixed" alternates, starting at random. */
export function roundAsks(ask: QuizAsk, rounds: number, rng: Rng = Math.random): Array<"song" | "artist"> {
  if (ask !== "mixed") return Array.from({ length: rounds }, () => ask);
  const first = rng() < 0.5 ? 0 : 1;
  return Array.from({ length: rounds }, (_, i) => ((i + first) % 2 === 0 ? "song" : "artist"));
}

/**
 * Four artist answers: the song's artist plus three others from the pool,
 * all distinct (by normalized name); null when the pool has too few artists.
 */
export function artistChoices(
  correct: PreviewTrack,
  pool: PreviewTrack[],
  rng: Rng = Math.random,
  avoid: ReadonlySet<string> = new Set(),
): { options: string[]; correctIndex: number } | null {
  const seen = new Set([artistKey(correct)]);
  const decoys: string[] = [];
  const candidates = shuffle(
    pool.filter((t) => t.id !== correct.id),
    rng,
  );
  const ordered = [...candidates.filter((t) => !avoid.has(artistKey(t))), ...candidates.filter((t) => avoid.has(artistKey(t)))];
  for (const track of ordered) {
    if (decoys.length >= CHOICES_PER_ROUND - 1) break;
    const key = artistKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    decoys.push(track.artist);
  }
  if (decoys.length < CHOICES_PER_ROUND - 1) return null;
  const options = shuffle([correct.artist, ...decoys], rng);
  return { options, correctIndex: options.indexOf(correct.artist) };
}

/** The rounds of a match, or null when the pool is too small. `cover` maps a CDN image to a URL the Activity may load. */
export function buildQuiz(
  pool: PreviewTrack[],
  p: { rounds: number; ask: QuizAsk },
  cover: (url: string | null) => string | null,
  rng: Rng = Math.random,
): (BuiltMatch & { secret: { audio: AudioRef[] } }) | null {
  if (pool.length < MIN_POOL) return null;
  const picks = pickRoundTracks(pool, p.rounds, rng);
  if (picks.length < p.rounds) return null;
  const asks = roundAsks(p.ask, p.rounds, rng);
  const answerIds = new Set(picks.map((t) => t.id));
  const answerArtists = new Set(picks.map(artistKey));

  const questions: RoundQuestion[] = [];
  const reveals: RoundReveal[] = [];
  const correct: number[] = [];
  const audio: AudioRef[] = [];
  picks.forEach((track, i) => {
    const ask = asks[i];
    let choices: string[];
    let index: number;
    if (ask === "artist") {
      const built = artistChoices(track, pool, rng, answerArtists);
      if (!built) return;
      choices = built.options;
      index = built.correctIndex;
    } else {
      const built = buildChoices(track, pool, rng, answerIds);
      choices = built.options.map((t) => displayTitle(t.title));
      index = built.correctIndex;
    }
    questions.push({ kind: "quiz", ask, choices });
    reveals.push({ kind: "quiz", correct: index, song: { title: displayTitle(track.title), artist: track.artist, cover: cover(track.cover ?? null) } });
    correct.push(index);
    audio.push({ preview: track.preview, source: track.source, ...(track.deezerId ? { deezerId: track.deezerId } : {}) });
  });
  if (questions.length < p.rounds) return null;
  return { questions, secret: { correct, reveals, audio } };
}
