import { describe, expect, it, vi } from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("axios", () => ({ default: { create: () => ({ get }) } }));

import { SpotifyService } from "../../services/spotify";

describe("SpotifyService.searchTrack", () => {
  it("keeps the artist ids of the match", async () => {
    get.mockResolvedValue({
      data: {
        tracks: [
          {
            data: {
              uri: "spotify:track:1", id: "1", name: "Song",
              albumOfTrack: { uri: "", name: "Album", id: "a", coverArt: { sources: [] } },
              artists: { items: [
                { uri: "spotify:artist:4q3ewBCX7sLwd24euuV69X", profile: { name: "Bad Bunny" } },
                { uri: "spotify:artist:06HL4z0CvFAxyc27GXpf02", profile: { name: "Taylor Swift" } }
              ] },
              contentRating: { label: "NONE" }, duration: { totalMilliseconds: 1000 }, playability: { playable: true }
            }
          }
        ]
      }
    });
    const track = await SpotifyService.getInstance().searchTrack("song bad bunny");
    expect(track?.artistIds).toEqual(["4q3ewBCX7sLwd24euuV69X", "06HL4z0CvFAxyc27GXpf02"]);
  });
});
