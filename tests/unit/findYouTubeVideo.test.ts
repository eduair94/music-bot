import { afterEach, describe, expect, it, vi } from "vitest";
import { askYtDlpForVideo, findYouTubeVideo, type VideoResult, youTubeRefusal } from "../../services/youtubeSearch";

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

// A public video whose owner turned embedding off (oEmbed 401) and that the
// search did not list: prod 2026-12-24, pasted 4 times, "Nothing found" 4 times.
describe("askYtDlpForVideo", () => {
  const access = { cookies: true, playerClient: "default,-tv_samsung" };

  it("describes the video with the bot's YouTube session", async () => {
    const json = vi.fn(async () => ({ title: "Woof", channel: "Epicleptic", duration: 12.3 })) as any;

    expect(await askYtDlpForVideo(ID, access, { json })).toEqual({ video: { id: ID, title: "Woof", author: "Epicleptic", durationSec: 12 } });
    expect(json).toHaveBeenCalledWith(`https://www.youtube.com/watch?v=${ID}`, expect.objectContaining({ youtube: access }));
  });

  it("has no length for a live stream", async () => {
    const json = vi.fn(async () => ({ title: "lofi radio", uploader: "Lofi Girl", duration: null })) as any;

    expect(await askYtDlpForVideo(ID, access, { json })).toEqual({ video: { id: ID, title: "lofi radio", author: "Lofi Girl", durationSec: null } });
  });

  it("says why YouTube keeps a video from us, and nothing when it does not know", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = (message: string) => ({ json: vi.fn(async () => { throw new Error(message); }) as any });

    expect(await askYtDlpForVideo(ID, access, failing(`ERROR: [youtube] ${ID}: Private video. Sign in if you've been granted access to this video`))).toEqual({ video: null, refused: "signIn" });
    expect(await askYtDlpForVideo(ID, access, failing("yt-dlp took longer than 12 s"))).toEqual({ video: null, refused: null });
  });
});

describe("youTubeRefusal", () => {
  // yt-dlp's own lines, from box83 (2026-12-21 and 2026-12-25).
  it.each([
    ["Private video. Sign in if you've been granted access to this video", "signIn"],
    ["This is a private video. Please sign in to verify that you may see it.", "signIn"],
    ["Join this channel to get access to members-only content like this video, and other exclusive perks.", "signIn"],
    ["Sign in to confirm your age. This video may be inappropriate for some users.", "signIn"],
    ["Sign in to confirm you’re not a bot. This helps protect our community.", "blocked"],
    ["This video is unavailable", "unavailable"],
    ["This video has been removed for violating YouTube's Terms of Service", "unavailable"],
    ["Video unavailable. It was blocked due to the claimed content by UMG.", "unavailable"],
    ["The uploader has not made this video available in your country", "unavailable"],
    ["This live stream recording is not available.", "unavailable"],
    ["This live event will begin in 3 hours.", "unavailable"],
    ["Video unavailable. This content isn't available, try again later. The current session has been rate-limited by YouTube", "blocked"],
    ["Unable to download webpage: HTTP Error 503: Service Unavailable", "blocked"],
    ["Please sign in. Use --cookies-from-browser or --cookies for the authentication.", "blocked"],
    ["Requested format is not available. Use --list-formats for a list of available formats", null],
    ["spawn yt-dlp ENOENT", null]
  ])("%s → %s", (line, reason) => expect(youTubeRefusal(`ERROR: [youtube] ${ID}: ${line}`)).toBe(reason));
});
