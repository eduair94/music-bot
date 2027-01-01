import { expect, describe, it, vi } from "vitest";

const music = vi.fn();
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<typeof import("../../services/youtubeSearch")>()),
  youtubeClient: async () => ({ music: { search: () => music() } })
}));

import { resolveSong } from "../../services/songMatch";

const hit = (id: string, title: string, artist: string, seconds: number) => ({ id, title, artists: [{ name: artist }], duration: { seconds } });
const songs = (...contents: unknown[]) => ({ songs: { contents } });

describe("a song and its instrumental of the same length", () => {
  it("do not share one remembered match", async () => {
    const dynamite = { artist: "BTS", durationSec: 199 };
    music.mockResolvedValue(songs(hit("iiiiiiiiiii", "Dynamite (Instrumental)", "BTS", 199)));
    expect((await resolveSong({ ...dynamite, title: "Dynamite - Instrumental" }))?.id).toBe("iiiiiiiiiii");
    music.mockResolvedValue(songs(hit("iiiiiiiiiii", "Dynamite (Instrumental)", "BTS", 199), hit("vvvvvvvvvvv", "Dynamite", "BTS", 199)));
    expect((await resolveSong({ ...dynamite, title: "Dynamite" }))?.id).toBe("vvvvvvvvvvv");
  });
});
