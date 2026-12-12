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
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  findYouTubeVideo: (id: string) => findYouTubeVideo(id)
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

  function usePlayer(search = vi.fn(async () => empty)) {
    played = null;
    service.player = {
      extractors: { store: { size: 1 }, get: () => null },
      nodes: { get: () => null },
      search,
      play: vi.fn(async (_channel: unknown, what: Played | { title: string }) => {
        played = "tracks" in what ? what : { tracks: [what as Played["tracks"][number]] };
        return { track: played.tracks[0], queue: { tracks: { size: 0 }, addTrack: () => undefined }, searchResult: { setTracks: () => ({ setPlaylist: () => undefined }) } };
      })
    };
    return search;
  }

  afterEach(() => {
    service.player = null;
    findYouTubeVideo.mockReset();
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

  it("still says nothing was found for a video YouTube does not have", async () => {
    usePlayer();
    findYouTubeVideo.mockResolvedValue(null);

    await expect(service.play(voice, `https://www.youtube.com/watch?v=${ID}`, text, 128, 100)).rejects.toBeInstanceOf(PlayError);
    expect(played).toBeNull();
  });

  it("is not asked about links that are not YouTube videos", async () => {
    usePlayer();

    await expect(service.play(voice, "https://example.com/song.mp3", text, 128, 100)).rejects.toBeInstanceOf(PlayError);
    expect(findYouTubeVideo).not.toHaveBeenCalled();
  });

  it("covers a typed search whose yt-dlp match the extractor then cannot describe", async () => {
    usePlayer();
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({ title: "search", entries: [{ id: ID, title: "x", duration: 281, uploader: null }] });
    findYouTubeVideo.mockResolvedValue(LISTED);

    await service.play(voice, "valerie amy winehouse", text, 128, 100);

    expect(played!.tracks[0].url).toBe(`https://www.youtube.com/watch?v=${ID}`);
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

    await service.play(voice, "https://www.youtube.com/playlist?list=PL123", text, 128, 100).catch(() => undefined);

    expect(search).not.toHaveBeenCalled();
    expect(played!.tracks[0].url).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(played!.tracks[0].title).toBe(LISTED.title);
  });
});
