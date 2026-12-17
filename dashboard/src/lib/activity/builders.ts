import "server-only";
import { artistKey, shuffle } from "../../../../shared/guessLogic";
import type { BuiltMatch } from "./engine";
import { buildHigherLower } from "./games/higherLowerLogic";
import { buildLyrics, type LyricSong, lyricLines, pickGap } from "./games/lyricsLogic";
import { buildQuiz } from "./games/quizLogic";
import { chartSongs, lyricsFor, previewPool } from "./sources";
import { mediaPath } from "./tokens";
import type { HigherLowerSetup, LyricsSetup, QuizSetup, RoomSetup } from "./types";

/**
 * Builds a match's questions from real data (lib/activity/sources.ts). Each
 * failure names the lobby message to show (games.notice.<code>).
 */
export type BuildOutcome = { ok: true; match: BuiltMatch } | { ok: false; notice: "no_songs" | "no_chart" | "no_lyrics" };

/** Songs whose lyrics are looked up at most, per round, before giving up. */
const LYRICS_TRIES_PER_ROUND = 3;
const LYRICS_PARALLEL = 4;

async function quiz(setup: QuizSetup, cover: (url: string | null) => string | null): Promise<BuildOutcome> {
  const built = buildQuiz(await previewPool(setup.genre), setup, cover);
  return built ? { ok: true, match: built } : { ok: false, notice: "no_songs" };
}

async function higherLower(setup: HigherLowerSetup, cover: (url: string | null) => string | null): Promise<BuildOutcome> {
  const built = buildHigherLower(await chartSongs(setup.market), setup, cover);
  return built ? { ok: true, match: built } : { ok: false, notice: "no_chart" };
}

/** Songs of the genre with usable lyrics, one artist each, looked up a few at a time until there are enough. */
async function lyrics(setup: LyricsSetup, cover: (url: string | null) => string | null): Promise<BuildOutcome> {
  const pool = await previewPool(setup.genre);
  const seenArtists = new Set<string>();
  const candidates = shuffle(pool).filter((track) => {
    const key = artistKey(track);
    if (seenArtists.has(key)) return false;
    seenArtists.add(key);
    return true;
  });
  const songs: LyricSong[] = [];
  const budget = Math.min(candidates.length, setup.rounds * LYRICS_TRIES_PER_ROUND);
  for (let i = 0; i < budget && songs.length < setup.rounds; i += LYRICS_PARALLEL) {
    const batch = candidates.slice(i, Math.min(i + LYRICS_PARALLEL, budget));
    const found = await Promise.all(
      batch.map(async (track) => {
        const text = await lyricsFor(track.artist, track.title);
        const lines = text ? lyricLines(text) : [];
        return lines.length && pickGap(lines) ? { track, lines } : null;
      }),
    );
    for (const song of found) if (song) songs.push(song);
  }
  const built = buildLyrics(songs, setup.rounds, cover);
  return built ? { ok: true, match: built } : { ok: false, notice: "no_lyrics" };
}

/** The questions for the room's selected game. */
export function buildMatch(setup: RoomSetup, secret: string): Promise<BuildOutcome> {
  const cover = (url: string | null) => mediaPath(url, secret);
  switch (setup.game) {
    case "quiz":
      return quiz(setup.quiz, cover);
    case "higherlower":
      return higherLower(setup.higherlower, cover);
    case "lyrics":
      return lyrics(setup.lyrics, cover);
  }
}
