/**
 * Finish the lyric: a song's title, two lines of its lyrics, and four lines
 * to pick the one that comes next. The decoys are other lines of the same
 * song, so knowing the song is the game. A gap is used only where the next
 * line is unambiguous: a chorus whose two lines lead to different places in
 * different verses is never asked.
 */
import { displayTitle, normalizeKey, type PreviewTrack, type Rng, shuffle } from "../../../../../shared/guessLogic";
import type { BuiltMatch } from "../engine";
import type { RoundQuestion, RoundReveal } from "../types";

export const CONTEXT_LINES = 2;
const CHOICES = 4;
/** Shorter songs (or instrumentals with a credit line) can't make a fair question. */
export const MIN_LINES = 8;
const MAX_LINE = 110;

const SECTION = /^[[(].*[\])]$/;

/** Lyric lines worth showing: no blanks, no "[Chorus]" headers, no credit lines, trimmed. */
export function lyricLines(plain: string): string[] {
  return plain
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line && !SECTION.test(line) && normalizeKey(line).length >= 2);
}

const key = (line: string) => normalizeKey(line);

export interface LyricGap {
  before: string[];
  answer: string;
  decoys: string[];
}

/**
 * Every position whose next line is the only one that ever follows its two
 * lines of context, and whose line differs from the one before it.
 */
export function fairGaps(lines: string[]): number[] {
  const keys = lines.map(key);
  const follows = new Map<string, Set<string>>();
  for (let i = CONTEXT_LINES; i < keys.length; i++) {
    const context = keys.slice(i - CONTEXT_LINES, i).join("\n");
    const set = follows.get(context) ?? new Set<string>();
    set.add(keys[i]);
    follows.set(context, set);
  }
  const gaps: number[] = [];
  for (let i = CONTEXT_LINES; i < keys.length; i++) {
    if (keys[i] === keys[i - 1] || lines[i].length > MAX_LINE) continue;
    if (follows.get(keys.slice(i - CONTEXT_LINES, i).join("\n"))?.size === 1) gaps.push(i);
  }
  return gaps;
}

/** A gap and three decoy lines from the same song, or null when the song can't make one. */
export function pickGap(lines: string[], rng: Rng = Math.random): LyricGap | null {
  if (lines.length < MIN_LINES) return null;
  const gaps = shuffle(fairGaps(lines), rng);
  for (const i of gaps) {
    const answer = lines[i];
    const blocked = new Set([key(answer), ...lines.slice(i - CONTEXT_LINES, i).map(key)]);
    const decoys: string[] = [];
    // Lines of a similar length first, so the answer can't be spotted by its shape.
    const pool = shuffle(lines, rng).sort((a, b) => Math.abs(a.length - answer.length) - Math.abs(b.length - answer.length));
    for (const line of pool) {
      if (decoys.length >= CHOICES - 1) break;
      const k = key(line);
      if (blocked.has(k) || line.length > MAX_LINE) continue;
      blocked.add(k);
      decoys.push(line);
    }
    if (decoys.length === CHOICES - 1) return { before: lines.slice(i - CONTEXT_LINES, i), answer, decoys };
  }
  return null;
}

/** One song's lyrics, ready to ask. */
export interface LyricSong {
  track: PreviewTrack;
  lines: string[];
}

/** The rounds of a match from songs with lyrics (one round per song), or null when fewer than `rounds` work. */
export function buildLyrics(
  songs: LyricSong[],
  rounds: number,
  cover: (url: string | null) => string | null,
  rng: Rng = Math.random,
): BuiltMatch | null {
  const questions: RoundQuestion[] = [];
  const reveals: RoundReveal[] = [];
  const correct: number[] = [];
  for (const song of songs) {
    if (questions.length >= rounds) break;
    const gap = pickGap(song.lines, rng);
    if (!gap) continue;
    const choices = shuffle([gap.answer, ...gap.decoys], rng);
    const index = choices.indexOf(gap.answer);
    questions.push({
      kind: "lyrics",
      song: { title: displayTitle(song.track.title), artist: song.track.artist, cover: cover(song.track.cover ?? null) },
      before: gap.before,
      choices,
    });
    reveals.push({ kind: "lyrics", correct: index });
    correct.push(index);
  }
  return questions.length >= rounds ? { questions, secret: { correct, reveals } } : null;
}
