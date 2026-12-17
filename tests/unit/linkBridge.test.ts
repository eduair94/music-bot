import { describe, expect, it } from "vitest";
import {
  appleArt,
  bridgeServiceOf,
  parseSpotifyEmbed,
  parseSpotifyUrl,
  spotifyApiTrackToSong,
  spotifyEntityToBridge,
} from "../../services/linkBridge";

const embedHtml = (entity: unknown) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></html>`;

const images = [
  { url: "https://i.scdn.co/64", maxWidth: 64 },
  { url: "https://i.scdn.co/640", maxWidth: 640 },
  { url: "https://i.scdn.co/300", maxWidth: 300 },
];

describe("Spotify links", () => {
  it("parses track/album/playlist URLs, with locale prefixes", () => {
    expect(parseSpotifyUrl(new URL("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=x"))).toEqual({ type: "track", id: "4uLU6hMCjMI75M1A2tKUQC" });
    expect(parseSpotifyUrl(new URL("https://open.spotify.com/intl-es/album/4aawyAB9vmqN3uQ7FjRGTy"))).toEqual({ type: "album", id: "4aawyAB9vmqN3uQ7FjRGTy" });
    expect(parseSpotifyUrl(new URL("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"))).toEqual({ type: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M" });
    expect(parseSpotifyUrl(new URL("https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt"))).toEqual({ type: "artist", id: "0gxyHStUsqpMadRV0Di1Qt" });
    expect(parseSpotifyUrl(new URL("https://open.spotify.com/show/0gxyHStUsqpMadRV0Di1Qt"))).toBeNull();
  });

  it("knows which service a link belongs to", () => {
    expect(bridgeServiceOf("https://open.spotify.com/track/abc")).toBe("spotify");
    expect(bridgeServiceOf("https://spotify.link/abc")).toBe("spotify");
    expect(bridgeServiceOf("https://music.apple.com/us/album/x/1")).toBe("apple");
    expect(bridgeServiceOf("https://www.deezer.com/track/1")).toBe("deezer");
    expect(bridgeServiceOf("https://youtube.com/watch?v=x")).toBeNull();
    expect(bridgeServiceOf("not a url")).toBeNull();
  });

  it("reads a track from the embed page with its largest cover", () => {
    const entity = { name: "Never Gonna Give You Up", artists: [{ name: "Rick Astley" }], duration: 213573, visualIdentity: { image: images } };
    const result = spotifyEntityToBridge(parseSpotifyEmbed(embedHtml(entity)), "track", "u", 100);
    expect(result).toEqual({
      kind: "song",
      song: { title: "Never Gonna Give You Up", artist: "Rick Astley", durationSec: 214, thumbnail: "https://i.scdn.co/640" },
      query: "Rick Astley - Never Gonna Give You Up",
    });
  });

  it("gives album songs the album cover and playlist songs none of their own", () => {
    const trackList = [
      { title: "A", subtitle: "X, Y", duration: 85400 },
      { title: "B", subtitle: "X", duration: 120000, isPlayable: false },
      { title: "C", subtitle: "Z", duration: 200000 },
    ];
    const album = spotifyEntityToBridge({ name: "Global Warming", trackList, visualIdentity: { image: images } }, "album", "u", 100);
    expect(album?.kind).toBe("collection");
    if (album?.kind !== "collection") return;
    expect(album.type).toBe("album");
    expect(album.songs.map((s) => s.title)).toEqual(["A", "C"]);
    expect(album.songs[0]).toEqual({ title: "A", artist: "X, Y", durationSec: 85, thumbnail: "https://i.scdn.co/640" });

    const playlist = spotifyEntityToBridge({ name: "Hits", trackList, coverArt: { sources: [{ url: "https://cover" }] } }, "playlist", "u", 1);
    if (playlist?.kind !== "collection") throw new Error("expected collection");
    expect(playlist.type).toBe("playlist");
    expect(playlist.thumbnail).toBe("https://cover");
    expect(playlist.songs).toEqual([{ title: "A", artist: "X, Y", durationSec: 85, thumbnail: null }]);
  });

  it("returns null for pages without data", () => {
    expect(parseSpotifyEmbed("<html></html>")).toBeNull();
    expect(spotifyEntityToBridge(null, "track", "u", 10)).toBeNull();
  });

  it("maps Web API tracks from our Spotify data API", () => {
    const t = {
      name: "Babydoll",
      duration_ms: 178822,
      artists: [{ name: "Jamie Miller" }],
      album: { images: [{ url: "https://a/300", width: 300 }, { url: "https://a/640", width: 640 }] },
    };
    expect(spotifyApiTrackToSong(t)).toEqual({ title: "Babydoll", artist: "Jamie Miller", durationSec: 179, thumbnail: "https://a/640" });
    expect(spotifyApiTrackToSong({ ...t, is_local: true })).toBeNull();
    expect(spotifyApiTrackToSong({ ...t, is_playable: false })).toBeNull();
    expect(spotifyApiTrackToSong(null)).toBeNull();
  });
});

describe("appleArt", () => {
  it("asks iTunes for 600 px art", () => {
    expect(appleArt("https://is1-ssl.mzstatic.com/image/thumb/Music/x/100x100bb.jpg")).toBe("https://is1-ssl.mzstatic.com/image/thumb/Music/x/600x600bb.jpg");
    expect(appleArt(undefined)).toBeNull();
  });
});
