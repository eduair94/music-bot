import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { htmlText, isoDurationSeconds, parseTidalArtistName, parseTidalEmbed, parseTidalTrackPage, parseTidalUrl, tidalEmbedUrl } from "../../services/tidal";

// Fixtures: tidal.com and embed.tidal.com pages fetched December 2026, trimmed
// to the parts the parser reads (JSON-LD, header, a few list items).
const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures/tidal", name), "utf8");

describe("parseTidalUrl", () => {
  it.each([
    ["https://tidal.com/browse/track/77646168", "track", "77646168"],
    ["https://tidal.com/track/77646168/u", "track", "77646168"],
    ["https://listen.tidal.com/album/77646153/track/77646168", "track", "77646168"],
    ["https://tidal.com/browse/album/soft-chill/77646153?u", "album", "77646153"],
    ["https://embed.tidal.com/albums/77646153", "album", "77646153"],
    ["https://tidal.com/browse/playlist/1b418bb8-90a7-4f87-901d-707993838346", "playlist", "1b418bb8-90a7-4f87-901d-707993838346"],
    ["https://tidal.com/artist/afterhour-chillout/7345430", "artist", "7345430"],
    ["https://tidal.com/browse/mix/006d3474dfde76d6248f611b30fe50", "mix", "006d3474dfde76d6248f611b30fe50"],
    ["https://www.tidal.com/video/12345", "video", "12345"]
  ])("%s → %s %s", (url, type, id) => {
    expect(parseTidalUrl(new URL(url))).toEqual({ type, id, url: `https://tidal.com/${type}/${id}` });
  });

  it.each(["https://tidal.com/", "https://tidal.com/browse/track/abc", "https://tidal.com/playlist/not-a-uuid", "https://tidal.link/abc", "https://example.com/track/1"])(
    "leaves %s alone",
    (url) => {
      expect(parseTidalUrl(new URL(url))).toBeNull();
    }
  );

  it("lists albums and playlists through the embed player", () => {
    expect(tidalEmbedUrl({ type: "album", id: "1", url: "" })).toBe("https://embed.tidal.com/albums/1");
    expect(tidalEmbedUrl({ type: "playlist", id: "u", url: "" })).toBe("https://embed.tidal.com/playlists/u");
    expect(tidalEmbedUrl({ type: "mix", id: "m", url: "" })).toBeNull();
  });
});

describe("Tidal pages", () => {
  it("read a track's song from its JSON-LD", () => {
    expect(parseTidalTrackPage(fixture("track.html"))).toEqual({
      title: "Internal Calm",
      artist: "Afterhour Chillout",
      durationSec: 214,
      thumbnail: "https://resources.tidal.com/images/6b8a4883/0e65/4764/a8e2/98ea78e9ca54/640x640.jpg"
    });
    expect(parseTidalTrackPage("<html></html>")).toBeNull();
  });

  it("read an artist's name", () => {
    expect(parseTidalArtistName(fixture("artist.html"))).toBe("Afterhour Chillout");
    expect(parseTidalArtistName(fixture("track.html"))).toBeNull();
  });

  it("read an album's songs from its embed, with the album's artist where songs leave it out", () => {
    const album = parseTidalEmbed(fixture("embed-album.html"));
    expect(album).toMatchObject({
      author: "Afterhour Chillout",
      thumbnail: "https://resources.tidal.com/images/6b8a4883/0e65/4764/a8e2/98ea78e9ca54/640x640.jpg"
    });
    expect(album!.title).toMatch(/^Soft Chill Out/);
    expect(album!.songs).toHaveLength(3);
    expect(album!.songs[0]).toEqual({
      title: "Wonderful Dream",
      artist: "Afterhour Chillout",
      durationSec: 242,
      thumbnail: "https://resources.tidal.com/images/6b8a4883/0e65/4764/a8e2/98ea78e9ca54/640x640.jpg"
    });
  });

  it("read a playlist's songs: each artist, decoded text, each song's own cover", () => {
    const playlist = parseTidalEmbed(fixture("embed-playlist.html"));
    expect(playlist).toMatchObject({ title: "New Arrivals", author: "TIDAL" });
    expect(playlist!.songs[1]).toMatchObject({ title: "Angel Of My Dreams 222 (feat. Lara Raj of KATSEYE)", artist: "JADE, Lara Raj", durationSec: 213 });
    expect(playlist!.songs.every((song) => song.thumbnail?.endsWith("640x640.jpg"))).toBe(true);
    expect(JSON.stringify(playlist)).not.toMatch(/&#39;|&amp;/);
  });

  it("find no songs on a page without a list", () => {
    expect(parseTidalEmbed(fixture("track.html"))).toBeNull();
  });
});

describe("helpers", () => {
  it("decode HTML text", () => {
    expect(htmlText("Know U Don&#39;t &amp; <b>more</b>&#x21;  &nbsp;")).toBe("Know U Don't & more!");
  });

  it("read ISO 8601 lengths", () => {
    expect(isoDurationSeconds("PT3M34S")).toBe(214);
    expect(isoDurationSeconds("PT1H2M")).toBe(3720);
    expect(isoDurationSeconds("PT0S")).toBeNull();
    expect(isoDurationSeconds("3:34")).toBeNull();
  });
});
