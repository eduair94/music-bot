import { describe, expect, it } from "vitest";
import type { PreviewTrack } from "../../../../../shared/guessLogic";
import { HIGHER, LOWER } from "../types";
import { buildHigherLower, type ChartSong, MIN_GAP, parseChartRows, pickChain } from "./higherLowerLogic";
import { buildLyrics, fairGaps, lyricLines, MIN_LINES, pickGap } from "./lyricsLogic";
import { isMarket, marketName } from "./markets";
import { artistChoices, buildQuiz, MIN_POOL, roundAsks } from "./quizLogic";

/** Deterministic rng (mulberry32). */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cover = (url: string | null) => (url ? `relay:${url}` : null);

function track(i: number, artist = `Artist ${i}`): PreviewTrack {
  return { id: `dz:${i}`, title: `Song ${i} (Remastered)`, artist, preview: `https://cdn/p${i}.mp3`, source: "deezer", deezerId: i, cover: `https://img/${i}.jpg` };
}

describe("music quiz", () => {
  it("alternates song and artist rounds in mixed mode", () => {
    const asks = roundAsks("mixed", 6, () => 0.1);
    expect(asks).toEqual(["song", "artist", "song", "artist", "song", "artist"]);
    expect(roundAsks("artist", 3)).toEqual(["artist", "artist", "artist"]);
  });

  it("gives four distinct artists including the right one", () => {
    const pool = Array.from({ length: 10 }, (_, i) => track(i, i % 2 ? "Same" : `Artist ${i}`));
    const built = artistChoices(pool[0], pool, seeded(1))!;
    expect(new Set(built.options.map((o) => o.toLowerCase())).size).toBe(4);
    expect(built.options[built.correctIndex]).toBe(pool[0].artist);
  });

  it("builds rounds whose secret matches the questions, with audio kept in the secret", () => {
    const pool = Array.from({ length: 30 }, (_, i) => track(i));
    const built = buildQuiz(pool, { rounds: 8, ask: "mixed" }, cover, seeded(7))!;
    expect(built.questions).toHaveLength(8);
    expect(built.secret.correct).toHaveLength(8);
    expect(built.secret.audio).toHaveLength(8);
    built.questions.forEach((q, i) => {
      if (q.kind !== "quiz") throw new Error("kind");
      expect(q.choices).toHaveLength(4);
      const reveal = built.secret.reveals[i];
      if (reveal.kind !== "quiz") throw new Error("kind");
      const shown = q.ask === "song" ? reveal.song.title : reveal.song.artist;
      expect(q.choices[built.secret.correct[i]]).toBe(shown);
      expect(reveal.song.title).not.toContain("Remastered");
      expect(reveal.song.cover).toMatch(/^relay:/);
    });
    // Nothing a client receives names the preview.
    expect(JSON.stringify(built.questions)).not.toContain(".mp3");
  });

  it("refuses a pool too small for four answers a round", () => {
    expect(buildQuiz(Array.from({ length: MIN_POOL - 1 }, (_, i) => track(i)), { rounds: 3, ask: "song" }, cover)).toBeNull();
  });
});

function row(rank: number, name: string, streams: number, type = "STREAMS") {
  return {
    chartEntryData: { currentRank: rank, rankingMetric: { type, value: String(streams) } },
    trackMetadata: { trackName: name, artists: [{ name: `${name} artist` }], displayImageUri: "https://i.scdn.co/image/ab67616d00001e02abc" },
  };
}

describe("higher or lower", () => {
  it("reads streams rows in chart order with the big cover", () => {
    const songs = parseChartRows([row(2, "B", 900), row(1, "A", 1000), row(3, "C", 0), row(4, "D", 5, "POINTS"), { junk: true }]);
    expect(songs.map((s) => s.title)).toEqual(["A", "B"]);
    expect(songs[0]).toMatchObject({ artist: "A artist", streams: 1000, cover: "https://i.scdn.co/image/ab67616d0000b273abc" });
    expect(parseChartRows(null)).toEqual([]);
  });

  it("chains songs far enough apart to be a real question", () => {
    const songs: ChartSong[] = Array.from({ length: 40 }, (_, i) => ({ title: `S${i}`, artist: "x", cover: null, streams: 1_000_000 + i * 60_000 }));
    const chain = pickChain(songs, 10, seeded(3))!;
    expect(chain).toHaveLength(11);
    expect(new Set(chain).size).toBe(11);
    for (let i = 1; i < chain.length; i++) {
      const high = Math.max(chain[i].streams, chain[i - 1].streams);
      expect(Math.abs(chain[i].streams - chain[i - 1].streams) / high).toBeGreaterThanOrEqual(MIN_GAP);
    }
  });

  it("gives up on a flat chart", () => {
    const flat: ChartSong[] = Array.from({ length: 20 }, (_, i) => ({ title: `S${i}`, artist: "x", cover: null, streams: 1000 + i }));
    expect(pickChain(flat, 5)).toBeNull();
  });

  it("hides the second song's streams until the reveal", () => {
    const songs: ChartSong[] = Array.from({ length: 20 }, (_, i) => ({ title: `S${i}`, artist: "x", cover: null, streams: 1000 * 2 ** i }));
    const built = buildHigherLower(songs, { rounds: 5, market: "br" }, cover, seeded(9))!;
    built.questions.forEach((q, i) => {
      if (q.kind !== "higherlower") throw new Error("kind");
      expect(q.b).not.toHaveProperty("streams");
      const reveal = built.secret.reveals[i];
      if (reveal.kind !== "higherlower") throw new Error("kind");
      expect(built.secret.correct[i]).toBe(reveal.streams > q.a.streams ? HIGHER : LOWER);
      if (i > 0) {
        const prev = built.questions[i - 1];
        if (prev.kind === "higherlower") expect(q.a.title).toBe(prev.b.title);
      }
    });
  });

  it("knows its markets", () => {
    expect(isMarket("global")).toBe(true);
    expect(isMarket("zz")).toBe(false);
    expect(marketName("global", "en", "Worldwide")).toBe("Worldwide");
    expect(marketName("br", "en", "Worldwide")).toBe("Brazil");
  });
});

const LYRICS = [
  "[Verse 1]",
  "Walking down the empty street",
  "Hearing nothing but my feet",
  "City lights are fading slow",
  "Nowhere left for me to go",
  "",
  "[Chorus]",
  "Hold on, hold on",
  "The night is young",
  "Sing it loud until it's done",
  "[Verse 2]",
  "Morning comes without a sound",
  "Paper cups all over the ground",
  "Hold on, hold on",
  "The night is young",
  "We are the lucky ones",
].join("\n");

describe("finish the lyric", () => {
  it("drops section headers and blanks", () => {
    const lines = lyricLines(LYRICS);
    expect(lines).not.toContain("[Chorus]");
    expect(lines).not.toContain("");
    expect(lines[0]).toBe("Walking down the empty street");
  });

  it("never asks a gap whose context leads to different lines", () => {
    const lines = lyricLines(LYRICS);
    const ambiguous = lines.indexOf("Sing it loud until it's done");
    expect(fairGaps(lines)).not.toContain(ambiguous);
    expect(fairGaps(lines)).not.toContain(lines.lastIndexOf("We are the lucky ones"));
    expect(fairGaps(lines)).toContain(lines.indexOf("City lights are fading slow"));
  });

  it("picks three decoys from the same song, none from the context", () => {
    const lines = lyricLines(LYRICS);
    for (let seed = 1; seed < 20; seed++) {
      const gap = pickGap(lines, seeded(seed))!;
      expect(gap.decoys).toHaveLength(3);
      expect(gap.decoys).not.toContain(gap.answer);
      for (const decoy of gap.decoys) {
        expect(lines).toContain(decoy);
        expect(gap.before).not.toContain(decoy);
      }
    }
    expect(pickGap(lines.slice(0, MIN_LINES - 1))).toBeNull();
  });

  it("builds one round per song and fails when too few songs work", () => {
    const songs = [1, 2, 3].map((i) => ({ track: track(i), lines: lyricLines(LYRICS) }));
    const built = buildLyrics(songs, 3, cover, seeded(4))!;
    expect(built.questions).toHaveLength(3);
    built.questions.forEach((q, i) => {
      if (q.kind !== "lyrics") throw new Error("kind");
      expect(q.choices).toHaveLength(4);
      expect(q.before).toHaveLength(2);
      expect(q.song.title).toBe(`Song ${i + 1}`);
    });
    expect(buildLyrics(songs, 4, cover)).toBeNull();
  });
});
