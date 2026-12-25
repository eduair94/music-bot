import { afterEach, describe, expect, it, vi } from "vitest";

// When YouTube bot-checks the server's IP, the extractor cannot describe a
// video link (its watch info has no formats) and the search comes back empty:
// every pasted link and every web-panel pick answered "Nothing found" (prod
// 2026-12-12, 4 of 4 links). The track is then built from the search listing
// and streams through the yt-dlp chain like a playlist entry.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ maxSongDuration: 0 }), isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));
vi.mock("../../utils/playFlow", () => ({ listenersElsewhere: () => null }));
vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: async () => null
}));
const findYouTubeVideo = vi.fn();
const askYtDlpForVideo = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  findYouTubeVideo: (id: string) => findYouTubeVideo(id),
  askYtDlpForVideo: (id: string) => askYtDlpForVideo(id)
}));

import { PlayError, DiscordPlayerService } from "../../services/discordPlayer";

const ID = "bixuI_GV5I0";
const LISTED = { id: ID, title: "Mark Ronson ft. Amy Winehouse - Valerie (Official Video)", author: "Mark Ronson", durationSec: 281 };

type Played = { tracks: Array<{ title: string; url: string; author: string; durationMS: number }> };

describe("a YouTube link the extractor cannot describe", () => {
  const service = DiscordPlayerService.getInstance() as unknown as {
    player: unknown;
    play: DiscordPlayerService["play"];
    listYouTubePlaylist: DiscordPlayerService["listYouTubePlaylist"];
  };
  const voice = { id: "vc1", guild: { id: "g1" } } as never;
  const text = { client: { user: { id: "bot" } } } as never;
  const empty = { isEmpty: () => true, tracks: [], playlist: null };
  let played: Played | null = null;

  /** The bits of a SearchResult that play() touches after the player answered. */
  function fakeResult(tracks: unknown[]) {
    const result = { tracks, setTracks: (next: unknown[]) => ((result.tracks = next), result), setPlaylist: () => result };
    return result;
  }

  function usePlayer(search = vi.fn(async () => empty)) {
    played = null;
    service.player = {
      extractors: { store: { size: 1 }, get: () => null },
      nodes: { get: () => null },
      search,
      play: vi.fn(async (_channel: unknown, what: string | Played | Played["tracks"][number]) => {
        // A string is a link the player would look up itself (what failed in prod).
        played = typeof what === "string" ? { tracks: [{ title: "", url: what, author: "", durationMS: 0 }] } : "tracks" in what ? what : { tracks: [what] };
        return { track: played.tracks[0], queue: { tracks: { size: 0 }, addTrack: () => undefined }, searchResult: fakeResult(played.tracks) };
      })
    };
    return search;
  }

  afterEach(() => {
    service.player = null;
    findYouTubeVideo.mockReset();
    askYtDlpForVideo.mockReset();
    vi.restoreAllMocks();
  });

  it("plays the video named by its search listing", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(LISTED);

    await service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100);

    expect(findYouTubeVideo).toHaveBeenCalledWith(ID);
    const track = played!.tracks[0];
    expect(track.url).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(track.title).toBe(LISTED.title);
    expect(track.author).toBe("Mark Ronson");
    expect(track.durationMS).toBe(281_000);
  });

  it("works for short links too", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(LISTED);

    await service.play(voice, `https://youtu.be/${ID}?si=abc`, text, 128, 100);

    expect(findYouTubeVideo).toHaveBeenCalledWith(ID);
    expect(played!.tracks[0].url).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });

  it("works for the link YouTube's Share button gives for a stream", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue({ ...LISTED, durationSec: null });

    await service.play(voice, `https://www.youtube.com/live/${ID}?si=abc`, text, 128, 100);

    expect(findYouTubeVideo).toHaveBeenCalledWith(ID);
    expect(played!.tracks[0].url).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });

  it("plays a video no public listing names (embedding off), as yt-dlp describes it", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(null);
    askYtDlpForVideo.mockResolvedValue({ video: { id: ID, title: "Woof", author: "Epicleptic", durationSec: 12 } });

    await service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100);

    expect(played!.tracks[0]).toMatchObject({ url: `https://www.youtube.com/watch?v=${ID}`, title: "Woof", durationMS: 12_000 });
  });

  it("does not ask yt-dlp about a video its listing names", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(LISTED);

    await service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100);

    expect(askYtDlpForVideo).not.toHaveBeenCalled();
  });

  it("says why YouTube keeps a video from the bot", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(null);
    askYtDlpForVideo.mockResolvedValue({ video: null, refused: "signIn" });

    const refusal = await service.play(voice, `https://studio.youtube.com/video/${ID}/edit`, text, 128, 100).catch((error) => error);

    expect(askYtDlpForVideo).toHaveBeenCalledWith(ID);
    expect(refusal).toBeInstanceOf(PlayError);
    expect(refusal.detail).toMatchObject({ reason: "signIn", site: "YouTube" });
    expect(played).toBeNull();
  });

  it("still says nothing was found when nobody knows why", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(null);
    askYtDlpForVideo.mockResolvedValue({ video: null, refused: null });

    const refusal = await service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100).catch((error) => error);

    expect(refusal).toBeInstanceOf(PlayError);
    expect(refusal.detail.reason).toBeUndefined();
    expect(played).toBeNull();
  });

  it("is not asked about links that are not YouTube videos", async () => {
    usePlayer();

    await expect(service.play(voice, "https://example.com/song.mp3", text, 128, 100)).rejects.toBeInstanceOf(PlayError);
    // An 11-character "v" on another site is not a YouTube video either.
    await expect(service.play(voice, "https://example.com/watch?v=abcdefghijk", text, 128, 100)).rejects.toBeInstanceOf(PlayError);
    expect(findYouTubeVideo).not.toHaveBeenCalled();
  });

  it("covers a typed search whose yt-dlp match the extractor then cannot describe, from yt-dlp's own listing", async () => {
    usePlayer();
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({ title: "search", entries: [{ id: ID, title: LISTED.title, duration: 281, uploader: "Mark Ronson" }] });

    await service.play(voice, "valerie amy winehouse", text, 128, 100);

    expect(findYouTubeVideo).not.toHaveBeenCalled();
    expect(played!.tracks[0]).toMatchObject({ url: `https://www.youtube.com/watch?v=${ID}`, title: LISTED.title, durationMS: 281_000 });
  });

  it("leaves a link the extractor described alone", async () => {
    const found = { isEmpty: () => false, tracks: [{ title: "From the extractor", url: `https://youtube.com/watch?v=${ID}`, author: "a", durationMS: 1 }], playlist: null, setTracks: () => undefined };
    usePlayer(vi.fn(async () => found as never));

    await service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100);

    expect(findYouTubeVideo).not.toHaveBeenCalled();
    expect(played!.tracks[0].title).toBe("From the extractor");
  });

  it("starts a playlist's first song from its listing entry, without looking it up", async () => {
    const search = usePlayer();
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({
      title: "Mix",
      entries: [
        { id: ID, title: LISTED.title, duration: 281, uploader: "Mark Ronson" },
        { id: "zC2SZOY80Dk", title: "Valerie (Audio)", duration: 227, uploader: null }
      ]
    });

    await service.play(voice, "https://www.youtube.com/playlist?list=PL123", text, 128, 100);

    expect(search).not.toHaveBeenCalled();
    expect(played!.tracks[0].url).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(played!.tracks[0].title).toBe(LISTED.title);
  });
});

// /playlists add, /collections import and the web player's link search look
// links up without playing them (DiscordPlayerService.search): they need the
// same listing fallback, or saving a YouTube song answers "Nothing found"
// while YouTube bot-checks the server (prod 2026-12-13: 3 of 3 watch-info
// lookups UNPLAYABLE).
describe("looking a YouTube link up without playing it", () => {
  const service = DiscordPlayerService.getInstance() as unknown as {
    player: unknown;
    search: DiscordPlayerService["search"];
  };
  const empty = { isEmpty: () => true, tracks: [], playlist: null };

  function usePlayer(search: (...args: unknown[]) => Promise<unknown> = vi.fn(async () => empty)) {
    service.player = { extractors: { store: { size: 1 }, get: () => null }, search };
    return search;
  }

  afterEach(() => {
    service.player = null;
    findYouTubeVideo.mockReset();
    askYtDlpForVideo.mockReset();
    vi.restoreAllMocks();
  });

  it("builds the track from the search listing", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(LISTED);

    const result = await service.search(`https://youtu.be/${ID}?si=abc`);

    expect(findYouTubeVideo).toHaveBeenCalledWith(ID);
    expect(result?.tracks[0]).toMatchObject({ url: `https://www.youtube.com/watch?v=${ID}`, title: LISTED.title, author: "Mark Ronson", durationMS: 281_000 });
  });

  it("also when the extractor throws instead of answering empty", async () => {
    usePlayer(vi.fn(async () => {
      throw new Error("No matching formats found");
    }));
    findYouTubeVideo.mockResolvedValue(LISTED);

    const result = await service.search(`https://www.youtube.com/watch?v=${ID}`);

    expect(result?.tracks[0]).toMatchObject({ title: LISTED.title });
  });

  it("passes who asked and the search engine to the player", async () => {
    const found = { isEmpty: () => false, tracks: [{ title: "Found" }], playlist: null };
    const search = usePlayer(vi.fn(async () => found));
    const user = { id: "u1" } as never;

    const result = await service.search("valerie", { requestedBy: user, searchEngine: "youtubeSearch" as never });

    expect(search).toHaveBeenCalledWith("valerie", { requestedBy: user, searchEngine: "youtubeSearch" });
    expect(result?.tracks[0]).toMatchObject({ title: "Found" });
    expect(findYouTubeVideo).not.toHaveBeenCalled();
  });

  it("does not ask YouTube about typed words or other sites", async () => {
    usePlayer();

    expect((await service.search("valerie"))?.isEmpty()).toBe(true);
    expect((await service.search("https://example.com/watch?v=abcdefghijk"))?.isEmpty()).toBe(true);
    expect(findYouTubeVideo).not.toHaveBeenCalled();
  });

  it("keeps the empty answer when YouTube has no such video", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(null);

    askYtDlpForVideo.mockResolvedValue({ video: null, refused: "unavailable" });

    expect((await service.search(`https://www.youtube.com/watch?v=${ID}`))?.isEmpty()).toBe(true);
  });
});
