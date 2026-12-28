import { normalize } from "../songMatch";

/**
 * Whether two titles name one podcast episode, for finding elsewhere the
 * episode another service named. Pure.
 */

/** Share of the words of both titles that they have in common. */
const SAME_TITLE = 0.8;

/** Words that tell parts and chapters apart as digits do (English, Spanish, Portuguese), and roman numerals. */
const NUMBER_WORDS = new Set(
  (
    "one two three four five six seven eight nine ten first second third fourth fifth final " +
    "uno dos tres cuatro cinco seis siete ocho nueve diez primera primero segunda segundo tercera tercero " +
    "um dois duas quatro sete oito nove dez primeira primeiro terceira terceiro " +
    "i ii iii iv v vi vii viii ix x xi xii"
  ).split(" ")
);

/** Fewer words than this ("Trailer", "Episode 1") is a title any show may have. */
const OWN_TITLE_WORDS = 4;

const wordsOf = (title: string): string[] => normalize(title).split(" ").filter(Boolean);

/** "Episode 171" and "Episode 172" differ in one word, and are two episodes. */
const numbersOf = (words: string[]): string => words.filter((word) => /\p{N}/u.test(word) || NUMBER_WORDS.has(word)).sort().join(" ");

const share = (words: string[], of: string[]): number => words.filter((word) => of.includes(word)).length / words.length;

/** The title alone does not tell whose episode it is. */
export const isAnybodysTitle = (title: string): boolean => wordsOf(title).length < OWN_TITLE_WORDS;

/** The same words but for a few, and the same numbers: enough only together with the length. */
export function sameEpisodeTitle(a: string, b: string): boolean {
  const [one, other] = [wordsOf(a), wordsOf(b)];
  if (!one.length || !other.length || numbersOf(one) !== numbersOf(other)) return false;
  return Math.min(share(one, other), share(other, one)) >= SAME_TITLE;
}

/**
 * Where the episode titled `title` is among `episodes` of a feed; -1 when none
 * is. Only the very title: a show has others like it ("La casa de las
 * calaveras", "La casa de las viudas"; a 37 min cut of a 213 min talk).
 */
export function findEpisodeTitled(episodes: ReadonlyArray<{ title: string }>, title: string): number {
  const wanted = normalize(title);
  return wanted ? episodes.findIndex((episode) => normalize(episode.title) === wanted) : -1;
}
