import { describe, expect, it } from "vitest";
import { compatibility, meter, overlap, sharedArtists, sharedGenres, sharedSongs, verdictFor } from "../../../../modules/community/services/matchLogic";

const a = (key: string, minutes: number) => ({ key, name: key.toUpperCase(), minutes });

describe("overlap", () => {
  it("is 1 for the same proportions, 0 for nothing in common", () => {
    expect(overlap([a("x", 10), a("y", 30)], [a("x", 1), a("y", 3)])).toBeCloseTo(1);
    expect(overlap([a("x", 10)], [a("y", 10)])).toBe(0);
    expect(overlap([], [a("y", 10)])).toBe(0);
  });

  it("sums the smaller share of each artist", () => {
    // A: x 50 %, y 50 %. B: x 25 %, z 75 %. In common: min(50, 25) = 25 %.
    expect(overlap([a("x", 5), a("y", 5)], [a("x", 1), a("z", 3)])).toBeCloseTo(0.25);
  });
});

describe("compatibility", () => {
  it("averages artist and genre overlap when both have genres", () => {
    const c = compatibility({
      a: [a("x", 5), a("y", 5)],
      b: [a("x", 1), a("z", 3)],
      genresA: [{ genre: "pop", minutes: 10 }],
      genresB: [{ genre: "pop", minutes: 4 }]
    });
    expect(c.artistOverlap).toBeCloseTo(0.25);
    expect(c.genreOverlap).toBeCloseTo(1);
    expect(c.score).toBe(63);
    expect(c.shared.map((s) => s.key)).toEqual(["x"]);
  });

  it("uses the artist overlap alone when a genre is unknown", () => {
    const c = compatibility({ a: [a("x", 5), a("y", 5)], b: [a("x", 1), a("z", 3)], genresA: [], genresB: [{ genre: "pop", minutes: 4 }] });
    expect(c.genreOverlap).toBeNull();
    expect(c.score).toBe(25);
  });
});

describe("sharedArtists", () => {
  it("lists artists both play, the biggest common share first", () => {
    const shared = sharedArtists([a("x", 1), a("y", 9)], [a("x", 5), a("y", 5)]);
    expect(shared.map((s) => s.key)).toEqual(["y", "x"]);
    expect(shared[0]).toMatchObject({ a: 9, b: 5, name: "Y" });
  });
});

describe("sharedGenres and sharedSongs", () => {
  it("keeps genres both listen to, by the smaller share", () => {
    expect(
      sharedGenres(
        [
          { genre: "rock", minutes: 8 },
          { genre: "pop", minutes: 2 }
        ],
        [
          { genre: "pop", minutes: 5 },
          { genre: "rock", minutes: 1 },
          { genre: "jazz", minutes: 4 }
        ]
      )
    ).toEqual(["pop", "rock"]);
  });

  it("keeps songs both asked for", () => {
    const mine = new Map([
      ["k1", { title: "One", plays: 3 }],
      ["k2", { title: "Two", plays: 1 }]
    ]);
    const theirs = new Map([
      ["k2", { title: "Two", plays: 4 }],
      ["k1", { title: "One", plays: 2 }],
      ["k3", { title: "Three", plays: 9 }]
    ]);
    expect(sharedSongs(mine, theirs).map((s) => s.title)).toEqual(["One", "Two"]);
  });
});

describe("verdict and meter", () => {
  it("bands the score", () => {
    expect([0, 10, 30, 50, 80, 95].map(verdictFor)).toEqual(["none", "low", "some", "good", "great", "twins"]);
  });

  it("draws ten cells", () => {
    expect(meter(0)).toBe("▱▱▱▱▱▱▱▱▱▱");
    expect(meter(63)).toBe("▰▰▰▰▰▰▱▱▱▱");
    expect(meter(100)).toBe("▰▰▰▰▰▰▰▰▰▰");
  });
});
