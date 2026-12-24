import { Player, QueryType, Track } from "discord-player";
import { Client, GatewayIntentBits } from "discord.js";
import { PassThrough } from "stream";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Prod 2026-12-10..24: 87 of 87 SoundCloud songs ended within 0.4 s, in
// silence. discord-player's extractor gave FFmpeg a network address, and the
// static FFmpeg we ship crashes on those inside our image. Our extractor
// gives the player the audio itself, like every other source.

const { get, resolveAlternative } = vi.hoisted(() => ({ get: vi.fn(), resolveAlternative: vi.fn() }));
vi.mock("axios", async (original) => {
  const real = (await original<typeof import("axios")>()).default;
  return { default: Object.assign(Object.create(real), { create: () => ({ get }), get: (...args: unknown[]) => get(...args) }) };
});

vi.mock("../../services/songMatch", async (original) => ({
  ...(await original<typeof import("../../services/songMatch")>()),
  resolveAlternative: (...args: unknown[]) => resolveAlternative(...args)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { isSoundCloudSong, isSoundCloudUrl, PipedSoundCloudExtractor, plainSoundCloudLink, SOUNDCLOUD_AUDIO_FORMAT, songFromOEmbed, soundCloudSong } from "../../services/soundcloud";
import { isVideoUnplayable, ytdlpStreamArgs } from "../../services/ytdlpStream";

const SONG = "https://soundcloud.com/illblu/magic-feat-bandokay-double-lz";

afterEach(() => get.mockReset());

describe("a SoundCloud song's audio", () => {
  let client: Client;
  let player: Player;

  beforeAll(() => {
    client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
    player = new Player(client, { skipFFmpeg: false });
  });
  afterAll(async () => {
    await player.destroy();
    await client.destroy();
  });

  it("reaches the player as a stream, never as an address for FFmpeg to open", async () => {
    const audio = new PassThrough();
    const open = vi.fn(async () => audio);
    const extractor = await player.extractors.register(PipedSoundCloudExtractor.withStream(open as never), {});
    const track = new Track(player, { title: "Magic", author: "iLLBLU", url: SONG, duration: "2:33", source: "soundcloud", queryType: QueryType.SOUNDCLOUD_TRACK });

    expect(extractor?.identifier).toBe("com.discord-player.soundcloudextractor");
    expect(await extractor!.stream(track)).toBe(audio);
    expect(open).toHaveBeenCalledWith(track);
  });

  it("only previewed by SoundCloud is as long as the song, which is how its other upload is found", async () => {
    const extractor = (await player.extractors.register(PipedSoundCloudExtractor.withStream(vi.fn() as never), {})) ?? player.extractors.get("com.discord-player.soundcloudextractor");
    // What SoundCloud's API says of a label's song (2026-12-24).
    const snippet = { title: "Shape of You", permalink_url: "https://soundcloud.com/edsheeran/shape-of-you", duration: 30_000, full_duration: 233_744, policy: "SNIP", user: { username: "Ed Sheeran" } };
    const whole = { ...snippet, duration: 233_744, policy: "ALLOW" };
    const getV2 = vi.fn().mockResolvedValueOnce(snippet).mockResolvedValueOnce(whole);
    (extractor as unknown as { internal: unknown }).internal = { tracks: { getV2, relatedV2: async () => [snippet] }, playlists: { getV2: async () => ({ title: "Set", user: {}, tracks: [snippet, whole] }) } };
    const context = (type: string) => ({ type, requestedBy: null }) as never;

    const [track] = (await extractor!.handle(snippet.permalink_url, context(QueryType.SOUNDCLOUD_TRACK))).tracks;
    expect(track.durationMS).toBe(233_000);
    expect((await extractor!.handle(snippet.permalink_url, context(QueryType.SOUNDCLOUD_TRACK))).tracks[0].durationMS).toBe(233_000);
    expect((await extractor!.handle("set", context(QueryType.SOUNDCLOUD_PLAYLIST))).tracks.map((t) => t.durationMS)).toEqual([233_000, 233_000]);
    expect((await extractor!.getRelatedTracks(track, { tracks: { some: () => false } } as never)).tracks[0].durationMS).toBe(233_000);

    resolveAlternative.mockResolvedValue(null);
    await DiscordPlayerService.getInstance().alternateFor(track, track.url);
    expect(resolveAlternative.mock.calls[0][0]).toEqual({ artist: "Ed Sheeran", title: "Shape of You", durationSec: 233 });
  });

  it("is never a Go+ song's 30-second preview", () => {
    const args = ytdlpStreamArgs(SONG, false, undefined, SOUNDCLOUD_AUDIO_FORMAT);
    expect(args[args.indexOf("--format") + 1]).toBe("bestaudio[format_id!*=preview]");
  });

  it("copy-protected goes straight to another upload: no local retry can play it", () => {
    expect(isVideoUnplayable("ERROR: [soundcloud] 770363113: This video is DRM protected")).toBe(true);
    expect(isVideoUnplayable("ERROR: unable to download video data: HTTP Error 403: Forbidden")).toBe(false);
  });
});

describe("a pasted SoundCloud link", () => {
  it("loses its share parameters and the mobile host the player does not know", async () => {
    expect(await plainSoundCloudLink("https://m.soundcloud.com/forss/flickermood?si=abc&utm_source=clipboard")).toBe("https://soundcloud.com/forss/flickermood");
    expect(await plainSoundCloudLink("https://www.soundcloud.com/forss/sets/soulhack/")).toBe("https://soundcloud.com/forss/sets/soulhack");
    // A private song keeps its secret, which is part of the path.
    expect(await plainSoundCloudLink("https://soundcloud.com/forss/demo/s-AbC123?si=x")).toBe("https://soundcloud.com/forss/demo/s-AbC123");
  });

  it("to a search page is the words searched for", async () => {
    expect(await plainSoundCloudLink("https://soundcloud.com/search?q=flickermood%20forss")).toBe("flickermood forss");
    expect(await plainSoundCloudLink("https://soundcloud.com/search/sounds?q=flickermood")).toBe("flickermood");
  });

  it("leaves everything else alone", async () => {
    for (const text of ["flickermood forss", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://notsoundcloud.com/a/b"]) {
      expect(await plainSoundCloudLink(text)).toBe(text);
      expect(isSoundCloudUrl(text)).toBe(false);
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("from the app's Share button is followed to the song, zeros in its code included", async () => {
    get.mockResolvedValue({ request: { res: { responseUrl: `${SONG}?si=1&utm_medium=text` } } });
    expect(await plainSoundCloudLink("https://on.soundcloud.com/a0B0c")).toBe(SONG);
  });

  it("whose share link goes nowhere, or elsewhere, stays as it was", async () => {
    get.mockRejectedValueOnce(new Error("timeout"));
    expect(await plainSoundCloudLink("https://on.soundcloud.com/a0B0c")).toBe("https://on.soundcloud.com/a0B0c");
    get.mockResolvedValueOnce({ request: { res: { responseUrl: "https://evil.example/x" } } });
    expect(await plainSoundCloudLink("https://on.soundcloud.com/a0B0c")).toBe("https://on.soundcloud.com/a0B0c");
  });
});

describe("a SoundCloud song the extractor cannot read", () => {
  it("is named by SoundCloud's oEmbed, to be matched on YouTube", async () => {
    get.mockResolvedValue({ data: { title: "Magic (feat. OFB, Bandokay & Double Lz) by iLLBLU", author_name: "iLLBLU", thumbnail_url: "https://i1.sndcdn.com/a.jpg" } });
    expect(await soundCloudSong(SONG)).toEqual({ title: "Magic (feat. OFB, Bandokay & Double Lz)", artist: "iLLBLU", durationSec: null, thumbnail: "https://i1.sndcdn.com/a.jpg" });
  });

  it("gives nothing when SoundCloud has no such song", async () => {
    get.mockRejectedValue(new Error("Request failed with status code 404"));
    expect(await soundCloudSong(SONG)).toBeNull();
    expect(songFromOEmbed(null)).toBeNull();
    expect(songFromOEmbed({ title: "Stand by Me" })).toEqual({ title: "Stand by Me", artist: "", durationSec: null, thumbnail: null });
  });

  it("is only asked about for songs, not accounts, sets or lists", async () => {
    for (const page of ["https://soundcloud.com/forss", "https://soundcloud.com/forss/sets/soulhack", "https://soundcloud.com/forss/likes", "https://soundcloud.com/", "words by someone"]) {
      expect(isSoundCloudSong(page)).toBe(false);
      expect(await soundCloudSong(page)).toBeNull();
    }
    expect(get).not.toHaveBeenCalled();
  });
});
