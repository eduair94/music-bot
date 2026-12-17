import { describe, expect, it } from "vitest";
import { artistsFromAuthors, blendTaste, MINUTES_PER_REQUEST, songKey } from "../../../../modules/community/services/playsLogic";

describe("artistsFromAuthors", () => {
  it("merges YouTube channel spellings and featured artists into one artist", () => {
    expect(
      artistsFromAuthors([
        { author: "Daft Punk - Topic", plays: 2 },
        { author: "Daft Punk", plays: 1 },
        { author: "Bad Bunny feat. Drake", plays: 4 },
        { author: "Unknown Artist", plays: 9 }
      ])
    ).toEqual([
      { key: "bad bunny", name: "Bad Bunny", plays: 4 },
      { key: "daft punk", name: "Daft Punk", plays: 3 }
    ]);
  });
});

describe("songKey", () => {
  it("treats video and audio uploads of a song as the same song", () => {
    expect(songKey("Get Lucky (Official Video)", "Daft Punk - Topic")).toBe(songKey("Get Lucky", "Daft Punk"));
    expect(songKey("Get Lucky [Official Audio]", "Daft Punk")).toBe(songKey("get lucky", "DAFT PUNK"));
    expect(songKey("Get Lucky", "Daft Punk")).not.toBe(songKey("One More Time", "Daft Punk"));
  });
});

describe("blendTaste", () => {
  it("adds requests to minutes listened, MINUTES_PER_REQUEST each", () => {
    const taste = blendTaste([{ key: "muse", name: "Muse", minutes: 4 }], [
      { author: "Muse - Topic", plays: 1 },
      { author: "Daft Punk", plays: 3 }
    ]);
    expect(taste).toEqual([
      { key: "daft punk", name: "Daft Punk", minutes: 3 * MINUTES_PER_REQUEST },
      { key: "muse", name: "Muse", minutes: 4 + MINUTES_PER_REQUEST }
    ]);
  });
});
