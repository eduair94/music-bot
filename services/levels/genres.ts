import { ArtistGenre } from "../../models/ListenerProfile";
import { claudeCredits } from "../ai/claudeCredits";
import { withTimeout } from "../growth/logic";
import { type ArtistMinutes, GENRES, type Genre, isGenre } from "./logic";

/**
 * Artist -> one of the card's genre buckets. Claude Haiku sorts the artists a
 * card needs the first time it sees them; the answer is kept for good in
 * `artistgenres` (null = sorted, fits no bucket). A failed or slow call only
 * means the card shows fewer genres this time.
 */

const MODEL = () => (process.env.LEVELS_GENRE_MODEL || "claude-haiku-5-5").trim();
/** Artists sorted per card: the top of the person's list is what decides the genre. */
const ARTISTS_PER_CARD = 25;
const CLAUDE_TIMEOUT_MS = 15_000;

const SYSTEM = [
  "You sort music artists into genre buckets for a listening card.",
  `Buckets: ${GENRES.join(", ")}, other.`,
  "pop = mainstream pop and dance-pop; hiphop = rap, trap, drill; rock = rock, punk, alternative rock; electronic = EDM, house, techno, DJs, lo-fi beats;",
  "latin = reggaeton, latin pop, cumbia, salsa, bachata, regional mexicano, MPB, sertanejo, funk carioca; rnb = R&B, soul-pop, neo-soul;",
  "metal = all metal and hardcore; indie = indie, bedroom pop, alt folk; jazz = jazz, blues, soul, funk classics; classical = classical, film scores, orchestral;",
  "asiapop = K-pop, J-pop, C-pop, anime and game songs; country = country, folk, americana, bluegrass;",
  "other = podcasts, YouTube channels that are not artists, unknown names, or anything you are unsure about.",
  "Pick the one bucket the artist is best known for."
].join(" ");

const SCHEMA = {
  type: "object",
  properties: {
    artists: {
      type: "array",
      items: {
        type: "object",
        properties: { i: { type: "integer" }, genre: { type: "string", enum: [...GENRES, "other"] } },
        required: ["i", "genre"],
        additionalProperties: false
      }
    }
  },
  required: ["artists"],
  additionalProperties: false
};

async function classify(names: string[]): Promise<Array<Genre | null>> {
  const result = await claudeCredits().generateJson<{ artists: Array<{ i: number; genre: string }> }>({
    feature: "levels_genres",
    model: MODEL(),
    system: SYSTEM,
    prompt: names.map((name, i) => `${i}. ${name}`).join("\n"),
    schema: SCHEMA,
    maxTokens: 120 + names.length * 24,
    timeoutMs: CLAUDE_TIMEOUT_MS
  });
  const out: Array<Genre | null> = names.map(() => null);
  for (const row of result.data.artists ?? []) {
    if (Number.isInteger(row.i) && row.i >= 0 && row.i < names.length) out[row.i] = isGenre(row.genre) ? row.genre : null;
  }
  return out;
}

/** Genre per artist key for the person's top artists; unknown ones are sorted now when Claude answers in time. */
export async function genresFor(artists: readonly ArtistMinutes[], timeoutMs = 9_000): Promise<Map<string, Genre | null>> {
  const top = artists.slice(0, ARTISTS_PER_CARD);
  const known = new Map<string, Genre | null>();
  if (top.length === 0) return known;
  const rows = await ArtistGenre.find({ key: { $in: top.map((a) => a.key) } })
    .lean<Array<{ key: string; genre: string | null }>>()
    .exec();
  for (const row of rows) known.set(row.key, isGenre(row.genre) ? row.genre : null);

  const missing = top.filter((a) => !known.has(a.key));
  if (missing.length === 0 || !claudeCredits().configured) return known;
  // Stored when Claude answers, even after the card stopped waiting: the next card has it.
  const sorting = classify(missing.map((a) => a.name)).then(
    async (sorted) => {
      await ArtistGenre.bulkWrite(
        missing.map((a, i) => ({
          updateOne: { filter: { key: a.key }, update: { $set: { name: a.name, genre: sorted[i] } }, upsert: true }
        })),
        { ordered: false }
      ).catch(() => undefined);
      return sorted;
    },
    (error: unknown) => {
      console.warn("[Levels] Genre sorting failed:", (error as Error)?.message ?? error);
      return null;
    }
  );
  const sorted = await withTimeout(sorting, timeoutMs, null);
  if (sorted) missing.forEach((a, i) => known.set(a.key, sorted[i]));
  return known;
}
