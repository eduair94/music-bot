import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// YouTube's search page is empty for some titles that exist (prod 12-22: two
// new servers, 4 "Nothing found" for "Violent Vira - S.E.X …" and for a
// /play_spotify song with a "|" in its name). YouTube Music knows them.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ maxSongDuration: 0 }), isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: async () => null
}));
const music = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  youtubeClient: async () => ({ music: { search: (query: string, options: { type: string }) => music(query, options.type) } })
}));

import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import { songForWords, wordsFound } from "../../services/songMatch";

const hit = (id: string, title: string, artist: string, seconds: number) => ({ id, title, artists: [{ name: artist }], duration: { seconds } });
const songs = (...contents: unknown[]) => ({ songs: { contents } });
const videos = (...contents: unknown[]) => ({ videos: { contents } });
const NARCISSIST = hit("E4fW4PURYRs", "S.E.X. Narcissist", "VIOLENT VIRA", 163);

beforeEach(() => {
  music.mockReset().mockResolvedValue({});
});

describe("songForWords", () => {
  it.each(["Violent Vira - S.E.X Narcacistt", "violent vira s.e.x narcissist"])("finds the song for %s, typo and all", async (query) => {
    music.mockResolvedValue(songs(NARCISSIST));
    expect(await songForWords(query)).toMatchObject({ id: "E4fW4PURYRs", durationSec: 163 });
  });

  it("finds a song looked up by its Spotify name", async () => {
    music.mockResolvedValue(songs(hit("aaaaaaaaaaa", "Meu Vício é Galega", "Iguzin", 150)));
    expect((await songForWords("Oh Galega da Porra | Meu Vício é Galega Iguzin"))?.id).toBe("aaaaaaaaaaa");
  });

  it("passes over hits that do not carry the words, then asks for videos", async () => {
    music.mockImplementation(async (_query: string, type: string) =>
      type === "song" ? songs(hit("bbbbbbbbbbb", "Eu Tou no Porto ou em Gaia", "tripsyhell", 180)) : videos(NARCISSIST)
    );
    expect((await songForWords("violent vira narcissist"))?.id).toBe("E4fW4PURYRs");
  });

  it("is null when nothing fits or YouTube Music fails", async () => {
    music.mockResolvedValue(songs(hit("bbbbbbbbbbb", "Something Else", "Nobody", 180)));
    expect(await songForWords("asdkjh qweoiu")).toBeNull();
    music.mockRejectedValue(new Error("429"));
    expect(await songForWords("violent vira")).toBeNull();
    expect(wordsFound("!!!", { id: "x", title: "!!!", artists: [], durationSec: null, thumbnail: null })).toBe(0);
  });
});

describe("/play with words YouTube's search has nothing for", () => {
  const service = DiscordPlayerService.getInstance() as unknown as {
    player: unknown;
    play: DiscordPlayerService["play"];
    listYouTubePlaylist: DiscordPlayerService["listYouTubePlaylist"];
  };
  const voice = { id: "vc1", guild: { id: "g1" } } as never;
  const text = { client: { user: { id: "bot" } } } as never;

  beforeEach(() => {
    vi.spyOn(service, "listYouTubePlaylist").mockResolvedValue({ title: "search", entries: [] });
    service.player = {
      extractors: { store: { size: 1 }, get: () => null },
      nodes: { get: () => null },
      search: vi.fn(async () => ({ isEmpty: () => true, tracks: [], playlist: null })),
      play: vi.fn(async (_channel: unknown, result: { tracks: unknown[] }) => ({ track: result.tracks[0], queue: { tracks: { size: 0 } }, searchResult: result }))
    };
  });
  afterEach(() => {
    service.player = null;
    vi.restoreAllMocks();
  });

  it("plays what YouTube Music finds", async () => {
    music.mockResolvedValue(songs(NARCISSIST));
    const { track } = await service.play(voice, "Violent Vira - S.E.X Narcacistt", text, 128, 100);
    expect(track).toMatchObject({ url: "https://www.youtube.com/watch?v=E4fW4PURYRs", title: "S.E.X. Narcissist", author: "VIOLENT VIRA", durationMS: 163_000 });
  });

  it("still says nothing was found when YouTube Music has nothing either", async () => {
    await expect(service.play(voice, "asdkjh qweoiu", text, 128, 100)).rejects.toBeInstanceOf(PlayError);
  });
});
