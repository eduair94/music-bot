import { describe, expect, it } from "vitest";
import { Candidate, coreTitle, normalize, pickBest, scoreCandidate, searchTextFor, SongQuery } from "../../services/songMatch";

const cand = (id: string, title: string, artists: string[], durationSec: number | null): Candidate => ({ id, title, artists, durationSec, thumbnail: null });

describe("normalize / coreTitle", () => {
  it("folds accents, case and punctuation", () => {
    expect(normalize("JAŸ-Z & Kanye")).toBe("jay z and kanye");
    expect(normalize("DeBÍ TiRAR MáS FOToS")).toBe("debi tirar mas fotos");
  });

  it("drops features, brackets and dash suffixes", () => {
    expect(coreTitle("Otis (feat. Otis Redding)")).toBe("otis");
    expect(coreTitle("Never Gonna Give You Up - Remastered 2022")).toBe("never gonna give you up");
    expect(coreTitle("Song [Official Video]")).toBe("song");
    expect(coreTitle("Song ft. Someone")).toBe("song");
  });
});

describe("pickBest", () => {
  it("prefers the album audio over a music video of another length (Otis, 179 s on Spotify)", () => {
    const song: SongQuery = { title: "Otis (feat. Otis Redding)", artist: "JAY-Z, Kanye West", durationSec: 179 };
    const best = pickBest(song, [
      cand("video", "JAY-Z, Kanye West - Otis ft. Otis Redding", ["KanyeWestVEVO"], 196),
      cand("album", "Otis (feat. Otis Redding)", ["JAŸ-Z", "Kanye West"], 179),
      cand("other", "Moment Of Clarity", ["JAŸ-Z"], 265),
    ]);
    expect(best?.id).toBe("album");
  });

  it("rejects a similar title by another artist with another length", () => {
    const song: SongQuery = { title: "Never Gonna Give You Up", artist: "Rick Astley", durationSec: 214 };
    expect(scoreCandidate(song, cand("x", "Never Give You Up", ["Jerry Butler"], 176))).toBeNull();
    expect(pickBest(song, [cand("x", "Never Give You Up", ["Jerry Butler"], 176), cand("ok", "Never Gonna Give You Up", ["Rick Astley"], 214)])?.id).toBe("ok");
  });

  it("rejects lengths more than 15 s apart even with the right title and artist", () => {
    const song: SongQuery = { title: "Babydoll", artist: "Jamie Miller", durationSec: 179 };
    expect(scoreCandidate(song, cand("x", "Babydoll", ["Jamie Miller"], 240))).toBeNull();
  });

  it("ranks a live or remix version below the studio one", () => {
    const song: SongQuery = { title: "Never Gonna Give You Up", artist: "Rick Astley", durationSec: 214 };
    const best = pickBest(song, [
      cand("live", "Never Gonna Give You Up (Live)", ["Rick Astley"], 212),
      cand("studio", "Never Gonna Give You Up", ["Rick Astley"], 214),
    ]);
    expect(best?.id).toBe("studio");
  });

  it("accepts a match without a known duration on title + artist", () => {
    const song: SongQuery = { title: "DtMF", artist: "Bad Bunny", durationSec: null };
    expect(pickBest(song, [cand("a", "DtMF", ["Bad Bunny"], 238)])?.id).toBe("a");
  });

  it("returns null when nothing fits", () => {
    const song: SongQuery = { title: "Totally Unknown Song", artist: "Nobody", durationSec: 200 };
    expect(pickBest(song, [cand("a", "Something Else", ["Someone"], 200)])).toBeNull();
  });
});

describe("searchTextFor", () => {
  it("searches artist + core title", () => {
    expect(searchTextFor({ title: "Otis (feat. Otis Redding)", artist: "JAY-Z, Kanye West", durationSec: 179 })).toBe("JAY-Z, Kanye West otis");
  });
});
