import { beforeEach, describe, expect, it, vi } from "vitest";

// Prod 2027-01-01: a video YouTube refuses waited 9-33 s for a copy. The same
// recording in another upload plays instead, and only then is it the song.

const music = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  youtubeClient: async () => ({ music: { search: (query: string, options: { type: string }) => music(query, options.type) } }),
  searchYouTubeWithin: async () => []
}));

import type { Track } from "discord-player";
import { DiscordPlayerService } from "../../services/discordPlayer";

const hit = (id: string, title: string, artist: string, seconds: number) => ({ id, title, artists: [{ name: artist }], duration: { seconds } });
const songs = (...contents: unknown[]) => ({ songs: { contents } });
const REFUSED = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
const trackOf = (title: string) => ({ title, author: "TLC", url: REFUSED, durationMS: 214_000, raw: { kept: true } }) as unknown as Track;

beforeEach(() => {
  music.mockReset().mockResolvedValue({});
});

describe("the same recording in another upload", () => {
  it("becomes the song's upload when its audio plays, not before", async () => {
    music.mockResolvedValue(songs(hit("aaaaaaaaaaa", "No Scrubs", "TLC", 214), hit("bbbbbbbbbbb", "No Scrubs", "TLC", 215)));
    const track = trackOf("No Scrubs (Official Video)");
    const twin = await DiscordPlayerService.getInstance().twinFor(track, REFUSED);
    expect(twin?.url).toBe("https://www.youtube.com/watch?v=bbbbbbbbbbb");
    expect(track).toMatchObject({ url: REFUSED, raw: { kept: true } });
    expect(track.raw).not.toHaveProperty("replacedFrom");
    twin!.use();
    expect(track).toMatchObject({ url: "https://www.youtube.com/watch?v=bbbbbbbbbbb", raw: { kept: true, replacedFrom: REFUSED, replacedVia: "ytmusic" } });
  });

  it("is none when the other upload is another version or another length", async () => {
    const service = DiscordPlayerService.getInstance();
    music.mockResolvedValue(songs(hit("bbbbbbbbbbb", "No Scrubs", "TLC", 214)));
    expect(await service.twinFor(trackOf("No Scrubs (Instrumental)"), REFUSED)).toBeNull();
    music.mockResolvedValue(songs(hit("bbbbbbbbbbb", "No Scrubs", "TLC", 250)));
    expect(await service.twinFor(trackOf("No Scrubs"), REFUSED)).toBeNull();
  });
});
