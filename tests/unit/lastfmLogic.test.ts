import { describe, expect, it } from "vitest";
import {
  cleanTitle,
  creditedListeners,
  isLiveSong,
  scrobbleSong,
  scrobbleThresholdMs,
  shouldScrobble
} from "../../services/lastfm/logic";

describe("cleanTitle", () => {
  it.each([
    ["Bohemian Rhapsody (Official Video Remastered)", "Bohemian Rhapsody"],
    ["Blinding Lights [Official Audio]", "Blinding Lights"],
    ["Levitating (Lyrics)", "Levitating"],
    ["As It Was (Official Music Video) | Harry Styles", "As It Was"],
    ["Titi Me Preguntó (Video Oficial)", "Titi Me Preguntó"],
    ["Get Lucky (Visualizer) (HD)", "Get Lucky"],
    ["\"Thriller\" 4K", "Thriller"],
    ["Halo - Official Video", "Halo"],
    ["Lose Yourself (Lyric Video)", "Lose Yourself"]
  ])("%s → %s", (raw, clean) => {
    expect(cleanTitle(raw)).toBe(clean);
  });

  it("keeps what names a different recording or a guest", () => {
    expect(cleanTitle("Stay (feat. Justin Bieber) (Official Video)")).toBe("Stay (feat. Justin Bieber)");
    expect(cleanTitle("Wonderwall (Live at Knebworth)")).toBe("Wonderwall (Live at Knebworth)");
    expect(cleanTitle("Strobe (Club Edit)")).toBe("Strobe (Club Edit)");
    expect(cleanTitle("Song 2 - 2012 Remaster")).toBe("Song 2 - 2012 Remaster");
  });
});

describe("scrobbleSong", () => {
  it("splits an 'Artist - Title' upload and drops the noise", () => {
    expect(scrobbleSong({ title: "Daft Punk - One More Time (Official Video)", author: "Daft Punk", durationMs: 320_000 })).toEqual({
      artist: "Daft Punk",
      track: "One More Time",
      durationSec: 320
    });
  });

  it("names the artist from a Topic or VEVO channel", () => {
    expect(scrobbleSong({ title: "Hey Jude (Remastered 2015)", author: "The Beatles - Topic", durationMs: 431_000 })).toMatchObject({
      artist: "The Beatles",
      track: "Hey Jude (Remastered 2015)"
    });
    expect(scrobbleSong({ title: "Umbrella (Official Music Video)", author: "RihannaVEVO", durationMs: 275_000 })).toMatchObject({
      artist: "Rihanna",
      track: "Umbrella"
    });
  });

  it("trusts a song we know from Spotify & co. as it is, album and main artist included", () => {
    expect(
      scrobbleSong({
        title: "Ignored",
        author: "Ignored",
        durationMs: 200_000,
        raw: { title: "Starboy", artist: "The Weeknd, Daft Punk", artists: ["The Weeknd", "Daft Punk"], album: "Starboy", durationSec: 230 }
      })
    ).toEqual({ artist: "The Weeknd", track: "Starboy", album: "Starboy", durationSec: 230 });
    expect(scrobbleSong({ title: "x", author: "y", durationMs: 1000, raw: { title: "Earth Song", artist: "Earth, Wind & Fire" } })).toMatchObject({
      artist: "Earth, Wind & Fire"
    });
  });

  it("gives up when there is no artist or title to send", () => {
    expect(scrobbleSong({ title: "(Official Video)", author: "Some Channel", durationMs: 200_000 })).toBeNull();
    expect(scrobbleSong({ title: "Untitled", author: " - Topic", durationMs: 200_000 })).toBeNull();
  });
});

describe("scrobble rules (last.fm/api/scrobbling)", () => {
  it("needs half the song or 4 minutes, whichever comes first", () => {
    expect(scrobbleThresholdMs(200_000)).toBe(100_000);
    expect(scrobbleThresholdMs(600_000)).toBe(240_000);
    expect(shouldScrobble({ durationMs: 200_000, playedMs: 99_999, live: false })).toBe(false);
    expect(shouldScrobble({ durationMs: 200_000, playedMs: 100_000, live: false })).toBe(true);
    expect(shouldScrobble({ durationMs: 600_000, playedMs: 240_000, live: false })).toBe(true);
  });

  it("never scrobbles a song under 30 seconds or a live stream", () => {
    expect(shouldScrobble({ durationMs: 29_000, playedMs: 29_000, live: false })).toBe(false);
    expect(shouldScrobble({ durationMs: 30_000, playedMs: 15_000, live: false })).toBe(true);
    expect(shouldScrobble({ durationMs: 0, playedMs: 600_000, live: false })).toBe(false);
    expect(shouldScrobble({ durationMs: 300_000, playedMs: 300_000, live: true })).toBe(false);
  });

  it("knows a live stream by its missing length or its flag", () => {
    expect(isLiveSong({ durationMs: 0 })).toBe(true);
    expect(isLiveSong({ durationMs: 180_000, raw: { live: true } })).toBe(true);
    expect(isLiveSong({ durationMs: 180_000, raw: { isLive: true } })).toBe(true);
    expect(isLiveSong({ durationMs: 180_000 })).toBe(false);
  });

  it("credits whoever was listening at the start and still is at the end", () => {
    expect([...creditedListeners(new Set(["a", "b", "c"]), new Set(["b", "c", "d"]))].sort()).toEqual(["b", "c"]);
  });
});
