import { afterEach, describe, expect, it, vi } from "vitest";
import { findYouTubeVideo, type VideoResult } from "../../services/youtubeSearch";

// Names a video for a link the extractor could not describe (bot check on
// the server's IP): the search listing first, oEmbed for what it misses.

const ID = "bixuI_GV5I0";
const result = (id: string, title: string): VideoResult => ({
  id,
  title,
  author: "Mark Ronson",
  durationText: "4:41",
  durationSec: 281,
  url: `https://www.youtube.com/watch?v=${id}`,
  isLive: false
});

describe("findYouTubeVideo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the listing whose id is the link's, not the first result", async () => {
    const search = vi.fn(async () => [result("otherVideo1", "A cover"), result(ID, "Valerie (Official Video)")]);
    vi.stubGlobal("fetch", vi.fn());

    expect(await findYouTubeVideo(ID, { search })).toEqual({ id: ID, title: "Valerie (Official Video)", author: "Mark Ronson", durationSec: 281 });
    expect(fetch).not.toHaveBeenCalled();
    // The id itself is the search, wide enough to list it among its uploads.
    expect(search).toHaveBeenCalledWith(ID, 5000, 20);
  });

  it("asks oEmbed when the search does not list it (a live stream), without a length", async () => {
    const search = vi.fn(async () => [result("otherVideo1", "A cover")]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "lofi radio", author_name: "Lofi Girl" }), { status: 200 })));

    expect(await findYouTubeVideo(ID, { search })).toEqual({ id: ID, title: "lofi radio", author: "Lofi Girl", durationSec: null });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(encodeURIComponent(`watch?v=${ID}`));
  });

  it("is null for a video YouTube does not have or keeps private", async () => {
    const search = vi.fn(async () => []);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not Found", { status: 404 })));

    expect(await findYouTubeVideo(ID, { search })).toBeNull();
  });

  it("is null when oEmbed cannot be reached", async () => {
    const search = vi.fn(async () => []);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));

    expect(await findYouTubeVideo(ID, { search })).toBeNull();
  });
});
