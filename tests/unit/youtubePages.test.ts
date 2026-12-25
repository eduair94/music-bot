import { afterEach, describe, expect, it, vi } from "vitest";

// Links people paste that are neither a video nor a playlist. Prod 12-23: a
// new server pasted an artist's channel ("Share" in the YouTube app) and read
// "Nothing found"; Liked Songs and a SoundCloud profile played a random song,
// because the player searches YouTube for a link it does not recognise.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ maxSongDuration: 0 }), isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));
vi.mock("../../utils/playFlow", () => ({ listenersElsewhere: () => null }));
const ytdlpJson = vi.fn();
vi.mock("../../services/ytdlpJson", async (original) => ({
  ...(await original<typeof import("../../services/ytdlpJson")>()),
  ytdlpJson: (url: string, options: unknown) => ytdlpJson(url, options)
}));
const songsByArtist = vi.fn();
vi.mock("../../services/songMatch", async (original) => ({
  ...(await original<typeof import("../../services/songMatch")>()),
  songsByArtist: (artist: string) => songsByArtist(artist)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { spotifySearchWords } from "../../services/linkBridge";
import { CHANNEL_SONGS, listingEntries, topicArtist, youTubePageOf } from "../../services/youtubeChannel";
import { normalizeYouTubeQuery } from "../../utils/youtubeUrl";

const WATCH = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("normalizeYouTubeQuery", () => {
  it.each([
    "https://www.youtube.com/live/dQw4w9WgXcQ?si=x",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
    "https://m.youtube.com/shorts/dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ?si=x",
    "https://studio.youtube.com/video/dQw4w9WgXcQ/edit",
    "https://studio.youtube.com/video/dQw4w9WgXcQ",
    "https://www.youtube.com/e/dQw4w9WgXcQ",
    "https://www.youtubekids.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/attribution_link?a=x&u=%2Fwatch%3Fv%3DdQw4w9WgXcQ%26feature%3Dshare",
    "https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ"
  ])("%s is that video", (link) => expect(normalizeYouTubeQuery(link)).toBe(WATCH));

  it("follows a wrapped link out of YouTube, and only one wrapper deep", () => {
    const spotify = "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT";
    expect(normalizeYouTubeQuery(`https://www.youtube.com/redirect?q=${encodeURIComponent(spotify)}`)).toBe(spotify);
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "https://www.youtube.com/redirect?q=https%3A%2F%2Fa.com", ""]) {
      expect(normalizeYouTubeQuery(`https://www.youtube.com/redirect?q=${encodeURIComponent(bad)}`)).toBe("https://www.youtube.com/redirect");
    }
  });

  it("reads a search page as the words searched for", () => {
    expect(normalizeYouTubeQuery("https://www.youtube.com/results?search_query=never+gonna+give")).toBe("never gonna give");
    expect(normalizeYouTubeQuery("https://music.youtube.com/search?q=never%20gonna")).toBe("never gonna");
  });

  it("reads an embedded playlist and a YouTube Music list page as the playlist", () => {
    expect(normalizeYouTubeQuery("https://www.youtube.com/embed/videoseries?list=PL123")).toBe("https://www.youtube.com/playlist?list=PL123");
    expect(normalizeYouTubeQuery("https://music.youtube.com/browse/VLPL123")).toBe("https://www.youtube.com/playlist?list=PL123");
  });
});

describe("youTubePageOf", () => {
  it.each([
    ["https://www.youtube.com/@merry-n7g", "https://www.youtube.com/@merry-n7g/videos"],
    ["https://www.youtube.com/@merry-n7g/playlists", "https://www.youtube.com/@merry-n7g/videos"],
    ["https://www.youtube.com/@x/shorts", "https://www.youtube.com/@x/shorts"],
    ["https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw/", "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw/videos"],
    ["https://www.youtube.com/c/RickAstley", "https://www.youtube.com/c/RickAstley/videos"],
    ["https://www.youtube.com/browse/MPREb_4pL8gzRtw1p", "https://music.youtube.com/browse/MPREb_4pL8gzRtw1p"]
  ])("%s lists %s", (link, first) => expect(youTubePageOf(normalizeYouTubeQuery(link))?.urls[0]).toBe(first));

  it.each([WATCH, "https://www.youtube.com/playlist?list=PL1", "https://www.youtube.com/", "https://soundcloud.com/@x", "rick astley"])("%s is none", (text) =>
    expect(youTubePageOf(text)).toBeNull()
  );
});

describe("listingEntries", () => {
  it("names the channel its videos leave out, and opens the tabs of a channel's own page", () => {
    const tab = { id: "UC1", title: "Rick - Videos", entries: [{ id: "a", title: "A", duration: 10 }, null, { id: "b", title: "B", live_status: "is_live" }] };
    expect(listingEntries({ uploader: "Rick", entries: [tab] })).toEqual([
      { id: "a", title: "A", duration: 10, uploader: "Rick" },
      { id: "b", title: "B", duration: null, uploader: "Rick", live: true }
    ]);
    expect(listingEntries(null)).toEqual([]);
  });

  it("knows an artist's Topic channel", () => {
    expect(topicArtist("Liam Gallagher - Topic")).toBe("Liam Gallagher");
    expect(topicArtist("Topic of the day")).toBeNull();
  });
});

describe("spotifySearchWords", () => {
  it("are the words of a Spotify search page only", () => {
    expect(spotifySearchWords("https://open.spotify.com/search/never%20gonna/tracks")).toBe("never gonna");
    expect(spotifySearchWords("https://open.spotify.com/intl-es/search/abba")).toBe("abba");
    expect(spotifySearchWords("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT")).toBeNull();
    expect(spotifySearchWords("https://open.spotify.com/search/%E0%A4%A")).toBeNull();
    expect(spotifySearchWords("abba")).toBeNull();
  });
});

describe("/play with one of those links", () => {
  const service = DiscordPlayerService.getInstance() as unknown as { player: unknown; play: DiscordPlayerService["play"] };
  const voice = { id: "vc1", guild: { id: "g1" } } as never;
  const text = { client: { user: { id: "bot" } } } as never;
  let queued: string[] = [];

  function usePlayer() {
    queued = [];
    const search = vi.fn(async (_query: string, _options: Record<string, unknown>) => ({ isEmpty: () => true, tracks: [], playlist: null }));
    const searchResult = { tracks: [] as unknown[], setTracks: (next: unknown[]) => ((searchResult.tracks = next), searchResult), setPlaylist: () => searchResult };
    service.player = {
      extractors: { store: { size: 1 }, get: () => null },
      nodes: { get: () => null },
      search,
      play: vi.fn(async (_channel: unknown, track: { url: string }) => {
        queued.push(track.url);
        return { track, searchResult, queue: { tracks: { size: 0 }, addTrack: (more: { url: string }[]) => queued.push(...more.map((t) => t.url)) } };
      })
    };
    return search;
  }
  const play = (link: string) => service.play(voice, link, text, 128, 500);
  const videos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `video${String(i).padStart(6, "0")}`, title: `Song ${i}`, duration: 200 }));

  afterEach(() => {
    service.player = null;
    ytdlpJson.mockReset();
    songsByArtist.mockReset();
  });

  it("queues a channel's newest uploads, not its whole history", async () => {
    usePlayer();
    ytdlpJson.mockResolvedValue({ title: "メリー - Videos", uploader: "メリー", entries: videos(80) });

    const result = await play("https://youtube.com/@merry-n7g?si=_LBpc7RNZvSbpJKQ");

    expect(ytdlpJson).toHaveBeenCalledWith("https://www.youtube.com/@merry-n7g/videos", expect.objectContaining({ limit: CHANNEL_SONGS }));
    expect(result.track.author).toBe("メリー");
    expect(queued).toHaveLength(CHANNEL_SONGS);
  });

  it("falls back to the channel's own page when it has no videos tab", async () => {
    usePlayer();
    ytdlpJson.mockRejectedValueOnce(new Error("This channel does not have a videos tab")).mockResolvedValueOnce({ title: "X", entries: [{ entries: videos(3) }] });

    await play("https://www.youtube.com/@x");

    expect(ytdlpJson.mock.calls.map(([url]) => url)).toEqual(["https://www.youtube.com/@x/videos", "https://www.youtube.com/@x"]);
    expect(queued).toHaveLength(3);
  });

  it("plays an artist's songs for their Topic channel, which lists nothing", async () => {
    usePlayer();
    ytdlpJson.mockRejectedValueOnce(new Error("no videos tab")).mockResolvedValueOnce({ title: "Liam Gallagher - Topic", entries: [] });
    songsByArtist.mockResolvedValue([{ id: "aaaaaaaaaaa", title: "Once", artists: ["Liam Gallagher"], durationSec: 200, thumbnail: null }]);

    await play("https://music.youtube.com/channel/UCwK2Grm574W1u-sBzLikldQ");

    expect(songsByArtist).toHaveBeenCalledWith("Liam Gallagher");
    expect(queued).toEqual(["https://www.youtube.com/watch?v=aaaaaaaaaaa"]);
  });

  it("goes to the stream a /live link means, and to the channel when nothing is live", async () => {
    const search = usePlayer();
    ytdlpJson.mockResolvedValueOnce({ title: "Lofi - Live", entries: [{ id: "soonsoonsoo", live_status: "is_upcoming" }, { id: "jfKfPfyJRdk", live_status: "is_live" }] });
    await expect(play("https://www.youtube.com/@LofiGirl/live")).rejects.toMatchObject({ code: "noResults" }); // the fake player finds nothing
    expect(search.mock.calls[0][0]).toBe("https://www.youtube.com/watch?v=jfKfPfyJRdk");

    usePlayer();
    ytdlpJson.mockResolvedValueOnce({ title: "Lofi - Live", entries: [{ id: "oldoldoldol", live_status: "was_live" }] }).mockResolvedValueOnce({ title: "Lofi - Videos", entries: videos(2) });
    await play("https://www.youtube.com/@LofiGirl/live");
    expect(queued).toHaveLength(2);
  });

  it.each(["https://open.spotify.com/user/someone", "https://soundcloud.com/forss", "https://www.youtube.com/"])("never searches YouTube for the address %s", async (link) => {
    const search = usePlayer();

    await expect(play(link)).rejects.toMatchObject({ code: "noResults" });

    expect(search.mock.calls.length).toBeGreaterThan(0);
    for (const [, options] of search.mock.calls) expect(options.fallbackSearchEngine).toBe("arbitrary");
  });

  it("still searches YouTube for words", async () => {
    const search = usePlayer();
    ytdlpJson.mockResolvedValue({ entries: [] });
    await expect(play("https://www.youtube.com/results?search_query=rick+astley")).rejects.toMatchObject({ code: "noResults" });
    expect(search.mock.calls[0][0]).toBe("rick astley");
    expect(search.mock.calls[0][1].fallbackSearchEngine).toBeUndefined();
  });
});
