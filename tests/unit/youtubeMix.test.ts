import { beforeEach, describe, expect, it, vi } from "vitest";

// Mix links (list=RD…) are made for the listener: yt-dlp cannot list them, so
// "/play <mix link>" answered "Nothing found" (prod 12-21 and 12-22, the same
// server both times) and autoplay ran dry after some videos. YouTube Music
// lists them.

const execute = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  youtubeClient: async () => ({ actions: { execute } })
}));
const ytdlpJson = vi.fn();
vi.mock("../../services/ytdlpJson", async (original) => ({
  ...(await original<typeof import("../../services/ytdlpJson")>()),
  ytdlpJson: (...args: unknown[]) => ytdlpJson(...args)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { listMix, mixOf, parseMix } from "../../services/youtubeMix";

const song = (videoId: string, title: string, artist: string, length?: string) => ({
  playlistPanelVideoRenderer: {
    videoId,
    title: { runs: [{ text: title }] },
    shortBylineText: { runs: [{ text: artist }] },
    ...(length ? { lengthText: { runs: [{ text: length }] } } : {})
  }
});
/** The part of YouTube Music's answer the parser walks to. */
const upNext = (...contents: unknown[]) => ({ data: { contents: { singleColumnMusicWatchNextResultsRenderer: { tabs: [{ playlistPanelRenderer: { contents } }] } } } });
const ANSWER = upNext(
  song("hUn7Gp_TIxs", "1988", "WANIMA", "1:17"),
  { playlistPanelVideoWrapperRenderer: { primaryRenderer: song("aaaaaaaaaaa", "Numb", "Linkin Park", "3:08"), counterpart: [{ counterpartRenderer: song("bbbbbbbbbbb", "Numb (Video)", "Linkin Park", "3:07") }] } },
  { automixPreviewVideoRenderer: {} },
  song("ccccccccccc", "Radio", "Someone")
);
const ARTIST_MIX = "https://www.youtube.com/playlist?list=RDEMe2qii1tKgiAptnuJHobfaA";

beforeEach(() => {
  execute.mockReset().mockResolvedValue(ANSWER);
  ytdlpJson.mockReset();
});

describe("mixOf", () => {
  it.each([
    [ARTIST_MIX, "RDEMe2qii1tKgiAptnuJHobfaA", null],
    ["https://www.youtube.com/playlist?list=RDq86PJp4lxTc", "RDq86PJp4lxTc", "q86PJp4lxTc"],
    ["https://music.youtube.com/playlist?list=RDAMVMq86PJp4lxTc", "RDAMVMq86PJp4lxTc", "q86PJp4lxTc"],
    ["https://www.youtube.com/watch?v=d749RT9kV_Q&list=RDd749RT9kV_Q", "RDd749RT9kV_Q", "d749RT9kV_Q"]
  ])("reads %s", (url, listId, videoId) => {
    expect(mixOf(url)).toEqual({ listId, videoId });
  });

  it.each(["https://www.youtube.com/playlist?list=PL123", "https://www.youtube.com/watch?v=d749RT9kV_Q", "https://notyoutube.com/playlist?list=RDq86PJp4lxTc", "ytsearch1:RD", "words"])("is null for %s", (url) => {
    expect(mixOf(url)).toBeNull();
  });
});

describe("listMix", () => {
  it("lists the songs in order, one entry per song, with their length when known", () => {
    expect(parseMix(ANSWER.data)).toEqual([
      { id: "hUn7Gp_TIxs", title: "1988", duration: 77, uploader: "WANIMA" },
      { id: "aaaaaaaaaaa", title: "Numb", duration: 188, uploader: "Linkin Park" },
      { id: "ccccccccccc", title: "Radio", duration: null, uploader: "Someone" }
    ]);
  });

  it("stops at the limit, and gives nothing for an answer without songs or a failed request", async () => {
    expect(await listMix(ARTIST_MIX, 2)).toHaveLength(2);
    execute.mockResolvedValue({ data: {} });
    expect(await listMix(ARTIST_MIX, 2)).toEqual([]);
    execute.mockRejectedValue(new Error("429"));
    expect(await listMix(ARTIST_MIX, 2)).toEqual([]);
  });
});

describe("DiscordPlayerService.listYouTubePlaylist", () => {
  const service = DiscordPlayerService.getInstance();

  it("takes a Mix yt-dlp refuses from YouTube Music", async () => {
    ytdlpJson.mockRejectedValue(new Error("ERROR: [youtube:tab] RDEM…: YouTube said: This playlist type is unviewable."));
    const listing = await service.listYouTubePlaylist(ARTIST_MIX, 50);
    expect(listing?.title).toBe("YouTube Mix: 1988");
    expect(listing?.entries.map((e) => e.id)).toEqual(["hUn7Gp_TIxs", "aaaaaaaaaaa", "ccccccccccc"]);
  });

  it("does so for the mix autoplay asks for when yt-dlp prints null for it", async () => {
    ytdlpJson.mockResolvedValue(null);
    const listing = await service.listYouTubePlaylist("https://www.youtube.com/watch?v=d749RT9kV_Q&list=RDd749RT9kV_Q", 25);
    expect(listing?.entries).toHaveLength(3);
    expect(execute).toHaveBeenCalledWith("/next", expect.objectContaining({ playlistId: "RDd749RT9kV_Q", videoId: "d749RT9kV_Q", client: "YTMUSIC" }));
  });

  it("keeps yt-dlp's listing when it has one, and asks nobody else about an ordinary playlist", async () => {
    ytdlpJson.mockResolvedValue({ title: "T", entries: [{ id: "x", title: "X" }] });
    expect((await service.listYouTubePlaylist(ARTIST_MIX, 50))?.title).toBe("T");
    ytdlpJson.mockRejectedValue(new Error("private"));
    expect(await service.listYouTubePlaylist("https://www.youtube.com/playlist?list=PL123", 50)).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });
});
