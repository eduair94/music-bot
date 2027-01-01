import { describe, expect, it } from "vitest";
import { Candidate, coreTitle, normalize, pickAlternative, pickBest, scoreCandidate, searchTextFor, songFromVideoTitle, SongQuery, videoIdOf } from "../../services/songMatch";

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

  it("never takes a cover for the song, however exact its length", () => {
    const song: SongQuery = { title: "Hotline Bling", artist: "Drake", durationSec: 267 };
    const covers = [
      cand("performed", "Hotline Bling (Originally Performed by Drake)", ["Release"], 267),
      cand("typo", "Hotline Bling (Originally Perfomed By Drake)", ["Release"], 267),
      cand("karaoke", "Hotline Bling (Karaoke with Background Vocals) [In the Style of Drake]", ["ProSound Karaoke Band"], 267),
      cand("tribute", "Hotline Bling (A Tribute To Drake)", ["Future Hitmakers"], 267),
      cand("popular", "Hotline Bling (Made Popular By Drake)", ["Party Tyme"], 267),
      cand("beat", "Hotline Bling (Instrumental)", ["Drake"], 267),
      cand("ru", "Hotline Bling (Караоке) Drake", ["x"], 267),
      cand("ja", "Hotline Bling (カラオケバージョン)", ["Drake"], 267),
      cand("es", "Hotline Bling (Al Estilo de Drake)", ["Ameritz"], 267),
      cand("es2", "Hotline Bling (Tributo a Drake)", ["x"], 267),
      cand("as", "Hotline Bling (As Performed by Drake)", ["x"], 267),
      cand("recorded", "Hotline Bling (Originally Recorded by Drake)", ["x"], 267),
      cand("beats", "Hotline Bling (Instrumentals)", ["Drake"], 267),
    ];
    for (const cover of covers) expect(pickBest(song, [cover]), cover.id).toBeNull();
    expect(pickBest(song, [...covers, cand("real", "Hotline Bling", ["Drake"], 271)])?.id).toBe("real");
    expect(pickAlternative(song, covers, new Set())).toBeNull();
    const concert = cand("concert", "Under Pressure (Live at the Freddie Mercury Tribute Concert)", ["Queen"], 200);
    expect(pickBest({ title: "Under Pressure", artist: "Queen", durationSec: 200 }, [concert])?.id).toBe("concert");
  });

  it("still finds a karaoke, instrumental or tribute recording somebody asked for", () => {
    const find = (title: string, artist: string, candidate: Candidate) => pickBest({ title, artist, durationSec: 200 }, [candidate])?.id;
    expect(find("Hotline Bling (Karaoke Version)", "Drake", cand("a", "Hotline Bling (Karaoke Version)", ["Drake"], 200))).toBe("a");
    expect(find("Jump - Instrumental", "Kris Kross", cand("b", "Jump (Instrumental)", ["Kris Kross"], 200))).toBe("b");
    expect(find("Tribute", "Tenacious D", cand("c", "Tribute", ["Tenacious D"], 200))).toBe("c");
    expect(find("Sorry", "ProSound Karaoke Band", cand("d", "Sorry (Karaoke)", ["ProSound Karaoke Band"], 200))).toBe("d");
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

describe("another upload of a song", () => {
  it("reads artist and title from a YouTube upload", () => {
    expect(songFromVideoTitle("Cardi B - WAP feat. Megan Thee Stallion [Official Music Video]", "Cardi B", 266)).toEqual({
      artist: "Cardi B",
      title: "WAP feat. Megan Thee Stallion [Official Music Video]",
      durationSec: 266,
    });
    expect(songFromVideoTitle("Hello", "AdeleVEVO", 367).artist).toBe("Adele");
    expect(songFromVideoTitle("Hello", "Adele - Topic", 295).artist).toBe("Adele");
  });

  it("finds the video id in any YouTube link", () => {
    expect(videoIdOf("https://www.youtube.com/watch?v=Tq92D6wQ1mg&list=x")).toBe("Tq92D6wQ1mg");
    expect(videoIdOf("https://youtu.be/6kLq3WMV1nU")).toBe("6kLq3WMV1nU");
    expect(videoIdOf("ytsearch1:Artist - Song")).toBeNull();
  });

  it("never returns the failed upload, and lets the artist vouch for a longer music video", () => {
    const song: SongQuery = { title: "WAP", artist: "Cardi B", durationSec: 266 };
    const failed = cand("aaaaaaaaaaa", "WAP (feat. Megan Thee Stallion)", ["Cardi B"], 266);
    const audio = cand("bbbbbbbbbbb", "WAP (feat. Megan Thee Stallion)", ["Cardi B", "Megan Thee Stallion"], 188);
    expect(pickAlternative(song, [failed, audio], new Set(["aaaaaaaaaaa"]))?.id).toBe("bbbbbbbbbbb");
    const cover = cand("ccccccccccc", "WAP", ["Some Cover Band"], 230);
    expect(pickAlternative(song, [failed, cover], new Set(["aaaaaaaaaaa"]))).toBeNull();
  });
});
