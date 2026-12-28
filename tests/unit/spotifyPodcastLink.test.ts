import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 9 Spotify episode links ended in "Nothing found" in 10 days (prod, 12-18..12-28):
// the show had no feed in Apple's directory, or the feed opened was another show's.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ maxSongDuration: 0 }), isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));
vi.mock("../../utils/playFlow", () => ({ listenersElsewhere: () => null }));
const found = vi.hoisted(() => ({ podcast: vi.fn(), search: vi.fn() }));
vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: async () => null,
  spotifyPodcast: (query: string) => found.podcast(query)
}));
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  searchYouTubeWithin: (...args: unknown[]) => found.search(...args)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { podcastQuery } from "../../services/sourceQueries";

const LINK = "https://open.spotify.com/episode/4hmE0Duv9XkeH1S9nYx85P?si=a96cd07f7bf24927";
const EPISODE = { title: "12 HISTORIAS DE TERROR PARA NO DORMIR (4 HORAS DE RELATOS DE TERROR REALES)", show: "SR. TENEBRALIA", durationSec: 13681 };
const VIDEO = { id: "itVy9yKK00M", title: EPISODE.title, author: "Sr. Tenebralia", durationSec: 13681, isLive: false };

describe("a Spotify episode link whose show has no feed", () => {
  const service = DiscordPlayerService.getInstance() as unknown as {
    player: unknown;
    play: DiscordPlayerService["play"];
    findSong: DiscordPlayerService["findSong"];
    listYouTubePlaylist: DiscordPlayerService["listYouTubePlaylist"];
  };
  const voice = { id: "vc1", guild: { id: "g1" } } as never;
  const text = { client: { user: { id: "bot" } } } as never;
  const played: Array<{ url: string; title: string; durationMS: number }> = [];
  let ytdlp: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    played.length = 0;
    found.podcast.mockResolvedValue({ query: podcastQuery({ show: EPISODE.show, episode: EPISODE.title, named: true, known: EPISODE.title }), episode: EPISODE });
    found.search.mockResolvedValue([]);
    ytdlp = vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue(null);
    service.player = {
      extractors: { store: { size: 1 }, get: () => null },
      nodes: { get: () => null },
      search: vi.fn(async () => ({ isEmpty: () => true, tracks: [], playlist: null })),
      play: vi.fn(async (_channel: unknown, what: { tracks: typeof played }) => {
        played.push(...what.tracks);
        return { track: what.tracks[0], queue: {}, searchResult: what };
      })
    };
  });

  afterEach(() => {
    service.player = null;
    vi.restoreAllMocks();
  });

  it("plays the same episode from YouTube", async () => {
    found.search.mockResolvedValue([{ ...VIDEO, id: "OchpPuGWJCg", title: "10 HISTORIAS DE TERROR", durationSec: 7822 }, VIDEO]);
    await service.play(voice, LINK, text);
    expect(played).toHaveLength(1);
    expect(played[0]).toMatchObject({ url: "https://www.youtube.com/watch?v=itVy9yKK00M", title: EPISODE.title, durationMS: 13681000 });
    expect(ytdlp).not.toHaveBeenCalled();
  });

  it("asks yt-dlp when YouTube's own search page has nothing that fits", async () => {
    ytdlp.mockResolvedValue({ title: "", entries: [{ id: VIDEO.id, title: VIDEO.title, duration: 13681, uploader: VIDEO.author }] });
    await service.play(voice, LINK, text);
    expect(played[0]?.url).toBe("https://www.youtube.com/watch?v=itVy9yKK00M");
  });

  it("says that it is only on Spotify when nobody else has it, and plays nothing", async () => {
    found.search.mockResolvedValue([{ ...VIDEO, durationSec: 600 }]);
    await expect(service.play(voice, LINK, text)).rejects.toMatchObject({ code: "noResults", detail: { reason: "spotifyPodcast" } });
    expect(played).toHaveLength(0);
  });

  it("does the same for a song put to the vote (/party)", async () => {
    const queue = { guild: { id: "g1" } } as never;
    await expect(service.findSong(queue, LINK, {})).rejects.toMatchObject({ detail: { reason: "spotifyPodcast" } });
    found.search.mockResolvedValue([VIDEO]);
    expect((await service.findSong(queue, LINK, {})).url).toBe("https://www.youtube.com/watch?v=itVy9yKK00M");
  });
});
