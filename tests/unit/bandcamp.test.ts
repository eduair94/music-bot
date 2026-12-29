import { Track } from "discord-player";
import { PassThrough } from "stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SiteExtractor } from "../../services/sites/extractor";
import { bandcampAudio, describeBandcamp } from "../../services/sites/bandcamp";
import { parseSiteInfo } from "../../services/sites/info";

// Bandcamp read from its own page: yt-dlp gets a "client challenge" there for
// every link since 2026-12. Web servers are faked, the extractor is real.

const SONG = "https://artist.bandcamp.com/track/roar";
const ALBUM = "https://artist.bandcamp.com/album/loud";

const song = (title: string, slug: string | null, extra: Record<string, unknown> = {}) => ({
  title,
  artist: null,
  duration: 156.945,
  title_link: slug && `/track/${slug}`,
  file: { "mp3-128": `https://t4.bcbits.example/stream/${slug}?p=0&ts=1&token=2` },
  ...extra
});

const pageOf = (data: unknown): string =>
  `<html><script data-tralbum="${JSON.stringify(data).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" data-embed="{}"></script></html>`;

let pages: Record<string, unknown>;
const web = vi.fn(async (input: string | URL) => {
  const url = String(input);
  if (url.startsWith("https://t4.bcbits.example/")) return new Response(`audio of ${url}`, { headers: { "content-type": "audio/mpeg" } });
  if (!(url in pages)) return new Response("gone", { status: 404 });
  const page = pages[url];
  return new Response(typeof page === "string" ? page : pageOf(page), { headers: { "content-type": "text/html" } });
});
const fetchImpl = web as unknown as typeof fetch;

beforeEach(() => {
  web.mockClear();
  pages = {
    [SONG]: { artist: "Tobias & Young", art_id: 17842474, current: { title: "Roar" }, trackinfo: [song('Roar "live" <3', "roar")] },
    [ALBUM]: {
      artist: "Tobias & Young",
      art_id: 3390257927,
      current: { title: "Loud" },
      trackinfo: [
        song("Not out yet", "later", { file: null }),
        song("One", "one"),
        song("Guest song", "two", { artist: "A Guest", duration: 60 }),
        song("No page of its own", null)
      ]
    }
  };
});

describe("a Bandcamp page", () => {
  it("gives a song's title, artist, length and cover, and says who asks", async () => {
    expect(parseSiteInfo(await describeBandcamp(SONG, fetchImpl), SONG, 1)).toEqual({
      kind: "item",
      title: 'Roar "live" <3',
      author: "Tobias & Young",
      thumbnail: "https://f4.bcbits.com/img/a0017842474_5.jpg",
      entries: [
        { url: SONG, title: 'Roar "live" <3', author: "Tobias & Young", durationSec: 157, thumbnail: "https://f4.bcbits.com/img/a0017842474_5.jpg", live: false }
      ]
    });
    expect((web.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ "User-Agent": expect.stringContaining("BypassMusicBot") });
  });

  it("gives an album's songs with their lengths, without those nobody can stream", async () => {
    const extractor = new SiteExtractor({ player: {} } as never, { fetch: fetchImpl });
    const { playlist, tracks } = await extractor.handle(ALBUM, {} as never);
    expect(playlist).toMatchObject({ title: "Loud", type: "album", url: ALBUM });
    expect(tracks.map((t) => [t.title, t.author, t.duration, t.url])).toEqual([
      ["One", "Tobias & Young", "2:37", "https://artist.bandcamp.com/track/one"],
      ["Guest song", "A Guest", "1:00", "https://artist.bandcamp.com/track/two"]
    ]);
    expect(web).toHaveBeenCalledTimes(1);
  });

  it("is refused as unavailable when the song is gone or cannot be streamed, as blocked when Bandcamp says no", async () => {
    const extractor = new SiteExtractor({ player: {} } as never, { fetch: fetchImpl });
    const refusalOf = async (url: string) => {
      expect((await extractor.handle(url, {} as never)).tracks).toEqual([]);
      return extractor.refusalFor(url);
    };
    expect(await refusalOf("https://artist.bandcamp.com/track/gone")).toBe("unavailable");
    pages[SONG] = { trackinfo: [song("Roar", "roar", { file: null })] };
    expect(await refusalOf(SONG)).toBe("unavailable");
    pages[ALBUM] = "<html>no songs</html>";
    expect(await refusalOf(ALBUM)).toBe("unavailable");
    web.mockResolvedValueOnce(new Response("no", { status: 403 }));
    expect(await refusalOf("https://artist.bandcamp.com/track/other")).toBe("blocked");
  });
});

describe("a Bandcamp song's audio", () => {
  it("is asked for when it plays (its address expires), without yt-dlp", async () => {
    const spawn = vi.fn();
    const extractor = new SiteExtractor({ player: {} } as never, { fetch: fetchImpl, spawn: spawn as never });
    const saved = new Track({} as never, { title: "Roar", url: SONG, queryType: "bypassSite" as never, raw: {} });
    const stream = (await extractor.stream(saved)) as unknown as PassThrough;
    const heard: Buffer[] = [];
    for await (const chunk of stream) heard.push(chunk as Buffer);
    expect(Buffer.concat(heard).toString()).toBe("audio of https://t4.bcbits.example/stream/roar?p=0&ts=1&token=2");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("fails the song, never a silent one, when it has none", async () => {
    pages[SONG] = { trackinfo: [] };
    await expect(bandcampAudio(SONG, fetchImpl)).rejects.toThrow("cannot be streamed");
  });
});
