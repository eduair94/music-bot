import { afterEach, describe, expect, it, vi } from "vitest";

// /collections import of a single YouTube video link goes through
// DiscordPlayerService.search, which builds the track from the search listing
// when YouTube will not describe the video to the server (bot check).

vi.mock("../../services/linkBridge", async (original) => ({
  ...(await original<typeof import("../../services/linkBridge")>()),
  bridgeLink: async () => null
}));
const findYouTubeVideo = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  findYouTubeVideo: (id: string) => findYouTubeVideo(id),
  askYtDlpForVideo: async () => ({ video: null, refused: "unavailable" })
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { ImportError, resolvePlaylist } from "../../services/collectionImport";

const ID = "bixuI_GV5I0";

describe("/collections import of a YouTube video link", () => {
  const service = DiscordPlayerService.getInstance() as unknown as { player: unknown };

  afterEach(() => {
    service.player = null;
    findYouTubeVideo.mockReset();
  });

  it("stores the video from its listing when the extractor comes back empty", async () => {
    service.player = { extractors: { store: { size: 1 }, get: () => null }, search: vi.fn(async () => ({ isEmpty: () => true, tracks: [], playlist: null })) };
    findYouTubeVideo.mockResolvedValue({ id: ID, title: "Valerie", author: "Mark Ronson", durationSec: 281 });

    const imported = await resolvePlaylist(`https://www.youtube.com/watch?v=${ID}`, null, 50);

    expect(imported.tracks).toEqual([expect.objectContaining({ title: "Valerie", author: "Mark Ronson", url: `https://www.youtube.com/watch?v=${ID}`, duration: 281 })]);
    expect(imported.platform).toBe("youtube");
  });

  it("still says not found when YouTube has no such video", async () => {
    service.player = { extractors: { store: { size: 1 }, get: () => null }, search: vi.fn(async () => ({ isEmpty: () => true, tracks: [], playlist: null })) };
    findYouTubeVideo.mockResolvedValue(null);

    await expect(resolvePlaylist(`https://www.youtube.com/watch?v=${ID}`, null, 50)).rejects.toBeInstanceOf(ImportError);
  });
});
