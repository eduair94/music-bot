import { readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Tidal and artist links through the link bridge, on recorded answers (no network):
// a Tidal page or embed, Deezer's and iTunes' APIs, Spotify's embed page.

const tidal = (name: string) => readFileSync(join(__dirname, "../fixtures/tidal", name), "utf8");

const routes = new Map<string, unknown>();
/** Where a short link ends up after its redirects (the final URL axios reports). */
const redirects = new Map<string, string>();
const get = vi.fn(async (url: string, options?: { params?: Record<string, unknown> }) => {
  const query = options?.params ? `?${new URLSearchParams(Object.entries(options.params).map(([k, v]) => [k, String(v)])).toString()}` : "";
  const key = `${url}${query}`;
  if (!routes.has(key)) throw new Error(`no recorded answer for ${key}`);
  return { data: routes.get(key), request: { res: { responseUrl: redirects.get(key) ?? url } } };
});

vi.mock("axios", () => {
  const http = { get };
  return { default: { create: () => http, get, isAxiosError: () => false } };
});

const { ARTIST_TOP_SONGS, artistKey, bridgeLink, bridgeServiceOf, unplayableBridgeLink } = await import("../../services/linkBridge");

const deezerTop = (n: number, artist: string) => ({
  data: Array.from({ length: n }, (_, i) => ({ title: `Hit ${i + 1}`, duration: 200 + i, artist: { name: artist }, album: { cover_big: `https://cdn/${i}.jpg` } }))
});

beforeEach(() => {
  routes.clear();
  redirects.clear();
  get.mockClear();
});

describe("public Apple Music playlists", () => {
  const id = "pl.u-Example123";
  const url = `https://music.apple.com/jp/playlist/${id}`;
  const link = `https://music.apple.com/jp/playlist/%E9%9F%B3/${id}?l=ja`;
  const track = {
    title: "First", artistName: "Artist", duration: 227640, contentDescriptor: { kind: "song" },
    artwork: { dictionary: { url: "https://is1-ssl.mzstatic.com/image/{w}x{h}bb.{f}" } }
  };
  const page = (items: unknown[], playlistId = id) => {
    const header = { title: "My list", contentDescriptor: { kind: "playlist", identifiers: { storeAdamID: playlistId } } };
    const sections = [
      { itemKind: "containerDetailHeaderLockup", items: [header] },
      { itemKind: "trackLockup", items },
      { itemKind: "bubbleLockup", items: [track] }
    ];
    return `<script type="application/json" id="serialized-server-data">${JSON.stringify({ data: [{ data: { sections } }] })}</script>`;
  };

  it("keeps the storefront, order, durations and queue limit for a shared playlist", async () => {
    routes.set(url, page([
      { ...track, isDisabled: true }, { ...track, title: "" }, track,
      { ...track, title: "Second", duration: null, artwork: null }, { ...track, title: "Third" }
    ]));
    expect(await bridgeLink(link, 2)).toMatchObject({
      kind: "collection", type: "playlist", title: "My list", url,
      songs: [
        { title: "First", artist: "Artist", durationSec: 228, thumbnail: "https://is1-ssl.mzstatic.com/image/600x600bb.jpg" },
        { title: "Second", artist: "Artist", durationSec: null, thumbnail: null }
      ]
    });
  });

  it("reads an editorial playlist without a title in its address", async () => {
    const editorial = "pl.abc0123";
    const address = `https://music.apple.com/us/playlist/${editorial}`;
    routes.set(address, page([track], editorial));
    expect(await bridgeLink(address)).toMatchObject({ kind: "collection", songs: [{ title: "First" }] });
  });

  it.each([page([]), page([track], "pl.other"), "<html>Unavailable</html>"])("never substitutes recommendations or another playlist", async html => {
    routes.set(url, html);
    expect(await bridgeLink(link)).toBeNull();
  });
});

describe("Tidal links", () => {
  it("belong to the bridge", () => {
    expect(bridgeServiceOf("https://listen.tidal.com/album/1")).toBe("tidal");
    expect(bridgeServiceOf("https://tidal.link/abc")).toBe("tidal");
  });

  it("play a track as its YouTube match, read from the track page", async () => {
    routes.set("https://tidal.com/track/77646168", tidal("track.html"));
    const result = await bridgeLink("https://tidal.com/browse/track/77646168?u", 10);
    expect(result).toEqual({
      kind: "song",
      song: { title: "Internal Calm", artist: "Afterhour Chillout", durationSec: 214, thumbnail: expect.stringMatching(/^https:\/\/resources\.tidal\.com\//) },
      query: "Afterhour Chillout - Internal Calm"
    });
  });

  it("queue an album's songs from its embed player, up to the room left", async () => {
    routes.set("https://embed.tidal.com/albums/77646153", tidal("embed-album.html"));
    const result = await bridgeLink("https://tidal.com/browse/album/77646153", 2);
    expect(result).toMatchObject({ kind: "collection", type: "album", url: "https://tidal.com/album/77646153" });
    if (result?.kind !== "collection") throw new Error("expected a collection");
    expect(result.songs.map((s) => s.title)).toEqual(["Wonderful Dream", "Sensitive Music"]);
  });

  it("queue a playlist's songs", async () => {
    routes.set("https://embed.tidal.com/playlists/1b418bb8-90a7-4f87-901d-707993838346", tidal("embed-playlist.html"));
    const result = await bridgeLink("https://tidal.com/browse/playlist/1b418bb8-90a7-4f87-901d-707993838346", 100);
    expect(result).toMatchObject({ kind: "collection", type: "playlist", title: "New Arrivals" });
  });

  it("play an artist's most played songs from Deezer, found by the artist's exact name", async () => {
    routes.set("https://tidal.com/artist/7345430", tidal("artist.html"));
    // Deezer's search ranks another artist first; only the exact name counts.
    routes.set("https://api.deezer.com/search/artist?q=Afterhour+Chillout&limit=10", { data: [{ id: 1, name: "Blank & Jones" }, { id: 2, name: "Afterhour  Chillout" }] });
    routes.set("https://api.deezer.com/artist/2", { name: "Afterhour Chillout", picture_big: "https://cdn/artist.jpg" });
    routes.set(`https://api.deezer.com/artist/2/top?limit=${ARTIST_TOP_SONGS}`, deezerTop(3, "Afterhour Chillout"));
    const result = await bridgeLink("https://tidal.com/browse/artist/7345430", 100);
    expect(result).toMatchObject({ kind: "collection", title: "Afterhour Chillout", thumbnail: "https://cdn/artist.jpg", url: "https://tidal.com/artist/7345430" });
    if (result?.kind !== "collection") throw new Error("expected a collection");
    expect(result.songs[0]).toEqual({ title: "Hit 1", artist: "Afterhour Chillout", durationSec: 200, thumbnail: "https://cdn/0.jpg" });
  });

  it("play nothing for an artist Deezer does not know by that name", async () => {
    routes.set("https://tidal.com/artist/7345430", tidal("artist.html"));
    routes.set("https://api.deezer.com/search/artist?q=Afterhour+Chillout&limit=10", { data: [{ id: 1, name: "Blank & Jones" }] });
    expect(await bridgeLink("https://tidal.com/artist/7345430", 100)).toBeNull();
  });

  it("refuse mixes and videos before asking anyone", async () => {
    expect(unplayableBridgeLink("https://tidal.com/browse/mix/006d3474dfde76d6248f611b30fe50")).toBe("tidalMix");
    expect(unplayableBridgeLink("https://tidal.com/browse/track/1")).toBeNull();
    expect(unplayableBridgeLink("not a link")).toBeNull();
    expect(await bridgeLink("https://tidal.com/browse/mix/006d3474dfde76d6248f611b30fe50", 10)).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});

describe("artist links", () => {
  it("Deezer: the artist's top songs, as many as fit", async () => {
    routes.set("https://api.deezer.com/artist/27", { name: "Daft Punk", picture_big: "https://cdn/dp.jpg" });
    routes.set("https://api.deezer.com/artist/27/top?limit=3", deezerTop(3, "Daft Punk"));
    const result = await bridgeLink("https://www.deezer.com/en/artist/27", 3);
    expect(result).toMatchObject({ kind: "collection", title: "Daft Punk", type: "playlist" });
    if (result?.kind !== "collection") throw new Error("expected a collection");
    expect(result.songs).toHaveLength(3);
  });

  it("Apple Music: the artist's name from iTunes, their top songs from Deezer", async () => {
    routes.set("https://itunes.apple.com/lookup?id=669771&country=us", { results: [{ wrapperType: "artist", artistName: "Rick Astley" }] });
    routes.set("https://api.deezer.com/search/artist?q=Rick+Astley&limit=10", { data: [{ id: 1236, name: "Rick Astley" }] });
    routes.set("https://api.deezer.com/artist/1236", { name: "Rick Astley" });
    routes.set(`https://api.deezer.com/artist/1236/top?limit=${ARTIST_TOP_SONGS}`, deezerTop(ARTIST_TOP_SONGS, "Rick Astley"));
    const result = await bridgeLink("https://music.apple.com/us/artist/rick-astley/669771", 100);
    if (result?.kind !== "collection") throw new Error("expected a collection");
    expect(result.songs).toHaveLength(ARTIST_TOP_SONGS);
    expect(result.url).toBe("https://music.apple.com/us/artist/rick-astley/669771");
  });

  it("Spotify: the embed page's ten most played", async () => {
    const trackList = Array.from({ length: 12 }, (_, i) => ({ title: `Song ${i}`, subtitle: "Rick Astley", duration: 213000 }));
    const entity = { type: "artist", name: "Rick Astley", trackList, visualIdentity: { image: [{ url: "https://i.scdn.co/a", maxWidth: 320 }] } };
    routes.set(
      "https://open.spotify.com/embed/artist/0gxyHStUsqpMadRV0Di1Qt",
      `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`
    );
    const result = await bridgeLink("https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt", 100);
    expect(result).toMatchObject({ kind: "collection", title: "Rick Astley", type: "playlist", thumbnail: "https://i.scdn.co/a" });
    if (result?.kind !== "collection") throw new Error("expected a collection");
    expect(result.songs).toHaveLength(ARTIST_TOP_SONGS);
  });

  it("compare artist names across services without case, accents or punctuation", () => {
    expect(artistKey("Beyoncé")).toBe(artistKey("BEYONCE"));
    expect(artistKey("Simon & Garfunkel")).toBe(artistKey("Simon and Garfunkel"));
    expect(artistKey("AC/DC")).toBe(artistKey("ACDC"));
    expect(artistKey("Blank & Jones")).not.toBe(artistKey("Afterhour Chillout"));
  });
});

describe("Spotify playlists Spotify will not show (private or deleted)", () => {
  // What open.spotify.com/embed answers for a playlist that is private or gone (12-19, prod probe).
  const notFoundPage = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { status: 404, title: "Page not found" } } })}</script>`;

  it("refuse with their reason instead of coming back empty", async () => {
    routes.set("https://open.spotify.com/embed/playlist/46A0f1BwLuFXxsoNRe49sO", notFoundPage);
    await expect(bridgeLink("https://open.spotify.com/playlist/46A0f1BwLuFXxsoNRe49sO?si=abc", 100)).resolves.toEqual({ kind: "refused", reason: "spotifyPrivate" });
  });

  it("tell a mix Spotify made for one listener, and Liked Songs, from a private playlist", async () => {
    routes.set("https://open.spotify.com/embed/playlist/37i9dQZF1F5p3rmiWPIYgZ", notFoundPage);
    for (const link of ["https://open.spotify.com/playlist/37i9dQZF1F5p3rmiWPIYgZ", "https://open.spotify.com/collection/tracks", "https://open.spotify.com/intl-es/collection"]) {
      await expect(bridgeLink(link, 100)).resolves.toEqual({ kind: "refused", reason: "spotifyPersonal" });
    }
  });

  it("leave a missing track or album as nothing found", async () => {
    routes.set("https://open.spotify.com/embed/album/4aawyAB9vmqN3uQ7FjRGTy", notFoundPage);
    expect(await bridgeLink("https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy", 10)).toBeNull();
  });

  it("do not mistake an embed page without its data for a private playlist", async () => {
    routes.set("https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M", "<html><body>Something went wrong</body></html>");
    expect(await bridgeLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", 10)).toBeNull();
  });
});

describe("Spotify podcast links (episodes and shows) play from the show's own feed", () => {
  // What open.spotify.com/embed answers for an episode and for a show (12-20, prod probe: a show's page shows its latest episode).
  const embed = (entity: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`;
  const episode = { type: "episode", name: "John Kiriakou UNLOADS on Hunting Terrorists", title: "John Kiriakou UNLOADS on Hunting Terrorists", subtitle: "Julian Dorey Daily" };

  it("an episode link becomes a podcast query for that episode of its show", async () => {
    const { parsePodcastQuery } = await import("../../services/sourceQueries");
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://open.spotify.com/embed/episode/6k2SjpWqUd9Fy9XOLCdjHk", embed(episode));
    const { query } = (await spotifyPodcast("https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk?si=1e55fb574f3e4e48"))!;
    expect(query).toMatch(/^bypass-podcast:show=/);
    expect((await spotifyPodcast("https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk"))!.episode).toMatchObject({ title: "John Kiriakou UNLOADS on Hunting Terrorists", show: "Julian Dorey Daily" });
    expect(parsePodcastQuery(query)).toEqual({ show: "Julian Dorey Daily", episode: "John Kiriakou UNLOADS on Hunting Terrorists", named: true, known: "John Kiriakou UNLOADS on Hunting Terrorists" });
  });

  it("the same link given as /podcast's show (with more:) keeps the episodes to queue after it", async () => {
    const { parsePodcastQuery, podcastQuery } = await import("../../services/sourceQueries");
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://open.spotify.com/embed/episode/6k2SjpWqUd9Fy9XOLCdjHk", embed(episode));
    const { query } = (await spotifyPodcast(podcastQuery({ show: "https://open.spotify.com/intl-es/episode/6k2SjpWqUd9Fy9XOLCdjHk?si=x", more: 2 })))!;
    expect(parsePodcastQuery(query)).toEqual({ show: "Julian Dorey Daily", episode: "John Kiriakou UNLOADS on Hunting Terrorists", more: 2, named: true, known: "John Kiriakou UNLOADS on Hunting Terrorists" });
  });

  it("a show link plays the show's latest episode", async () => {
    const { parsePodcastQuery } = await import("../../services/sourceQueries");
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://open.spotify.com/embed/show/6CVBBgbtybzUrC7wcSVsuR", embed({ ...episode, name: "Latest", title: "Latest" }));
    expect(parsePodcastQuery((await spotifyPodcast("https://open.spotify.com/show/6CVBBgbtybzUrC7wcSVsuR"))!.query)).toEqual({ show: "Julian Dorey Daily", episode: undefined, named: true, known: "Latest" });
    routes.set("https://open.spotify.com/embed/show/0gxyHStUsqpMadRV0Di1Qt", embed({ type: "show", name: "The Daily" }));
    expect(parsePodcastQuery((await spotifyPodcast("https://open.spotify.com/show/0gxyHStUsqpMadRV0Di1Qt"))!.query)).toEqual({ show: "The Daily", episode: undefined, named: true });
  });

  it("leaves every other query alone, without asking Spotify", async () => {
    const { podcastQuery } = await import("../../services/sourceQueries");
    const { spotifyPodcast } = await import("../../services/linkBridge");
    for (const query of ["never gonna give you up", "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", "https://youtube.com/watch?v=x", podcastQuery({ show: "The Daily" })]) {
      expect(await spotifyPodcast(query)).toBeNull();
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("goes on with the link as it was when Spotify does not say (page without data, or down)", async () => {
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://open.spotify.com/embed/episode/6k2SjpWqUd9Fy9XOLCdjHk", "<html>Something went wrong</html>");
    expect(await spotifyPodcast("https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk")).toBeNull();
    expect(await spotifyPodcast("https://open.spotify.com/episode/0000000000AAAAAAAAAAaa")).toBeNull();
  });
});

describe("Spotify short links (the app's Share button) to a podcast", () => {
  it("are followed: an episode behind a spotify.link plays from its show's feed", async () => {
    const { parsePodcastQuery } = await import("../../services/sourceQueries");
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://spotify.link/AbCdEf123", "<html></html>");
    redirects.set("https://spotify.link/AbCdEf123", "https://open.spotify.com/episode/6k2SjpWqUd9Fy9XOLCdjHk?si=x");
    const entity = { type: "episode", title: "John Kiriakou UNLOADS", subtitle: "Julian Dorey Daily" };
    routes.set("https://open.spotify.com/embed/episode/6k2SjpWqUd9Fy9XOLCdjHk", `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`);
    expect(parsePodcastQuery((await spotifyPodcast("https://spotify.link/AbCdEf123"))!.query)).toEqual({ show: "Julian Dorey Daily", episode: "John Kiriakou UNLOADS", named: true, known: "John Kiriakou UNLOADS" });
  });

  it("leave a short link to a song to the bridge", async () => {
    const { spotifyPodcast } = await import("../../services/linkBridge");
    routes.set("https://spotify.link/Song123", "<html></html>");
    redirects.set("https://spotify.link/Song123", "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
    expect(await spotifyPodcast("https://spotify.link/Song123")).toBeNull();
  });
});
