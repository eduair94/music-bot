import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { createPodcastDirectory, showChoiceName } from "../../services/podcasts/directory";

const XML = readFileSync(join(__dirname, "../fixtures/podcasts/feed.xml"), "utf8");
const SHOW = {
  wrapperType: "track",
  kind: "podcast",
  collectionId: 173001861,
  collectionName: "Dan Carlin's Hardcore History",
  artistName: "Dan Carlin",
  feedUrl: "https://feeds.feedburner.com/dancarlin/history?format=xml",
  artworkUrl600: "https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/49/b7/eb/600x600bb.jpg",
  trackCount: 13,
  primaryGenreName: "History"
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "text/javascript" } });

function fakeFetch(feed: () => Response = () => new Response(XML, { headers: { "content-type": "application/rss+xml" } })) {
  return vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.hostname === "itunes.apple.com" && url.pathname === "/search") return json({ resultCount: 1, results: [SHOW, { kind: "podcast" }] });
    if (url.hostname === "itunes.apple.com" && url.pathname === "/lookup") return json({ resultCount: 1, results: [SHOW] });
    if (url.hostname === "feeds.feedburner.com") return feed();
    return json({}, 404);
  });
}

describe("the podcast directory", () => {
  it("searches iTunes for shows (keyless) and keeps those with a feed", async () => {
    const fetch = fakeFetch();
    const shows = await createPodcastDirectory({ fetch }).searchShows("hardcore history", 5);
    expect(shows).toEqual([
      {
        id: "173001861",
        title: "Dan Carlin's Hardcore History",
        author: "Dan Carlin",
        feedUrl: SHOW.feedUrl,
        artwork: SHOW.artworkUrl600,
        episodes: 13,
        genre: "History"
      }
    ]);
    const url = new URL(String(fetch.mock.calls[0][0]));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ media: "podcast", entity: "podcast", term: "hardcore history", limit: "5" });
  });

  it("finds a show by id or, typed without picking, by its words", async () => {
    const fetch = fakeFetch();
    const directory = createPodcastDirectory({ fetch });
    expect((await directory.show("173001861"))?.title).toBe("Dan Carlin's Hardcore History");
    expect(String(fetch.mock.calls.at(-1)![0])).toMatch(/\/lookup\?id=173001861/);
    expect((await directory.show("hardcore history"))?.id).toBe("173001861");
  });

  it("reads a show's episodes and caches the feed", async () => {
    const fetch = fakeFetch();
    const directory = createPodcastDirectory({ fetch });
    const first = await directory.episodes("173001861");
    expect(first?.show.title).toBe("Dan Carlin's Hardcore History");
    expect(first?.episodes).toHaveLength(3);
    await directory.episodes("173001861");
    expect(fetch.mock.calls.filter(([u]) => String(u).includes("feedburner"))).toHaveLength(1);
  });

  it("reads only the start of a huge feed", async () => {
    const huge = XML.replace("</channel>", "<item><title>x</title>" + "y".repeat(3000) + "</item></channel>");
    const fetch = fakeFetch(() => new Response(huge));
    const feed = await createPodcastDirectory({ fetch, maxFeedBytes: XML.indexOf("Show 73") }).episodes("173001861");
    expect(feed?.episodes.map((e) => e.title)).toEqual(["Bonus: Q&A with Dan & friends", "Show 74 - Mania for Subjugation IV"]);
  });

  it("answers null or empty when iTunes or the feed fails", async () => {
    const down = vi.fn(async () => Promise.reject(new Error("offline")));
    const directory = createPodcastDirectory({ fetch: down });
    expect(await directory.searchShows("x", 5)).toEqual([]);
    expect(await directory.show("1")).toBeNull();
    expect(await directory.episodes("1")).toBeNull();
    const broken = createPodcastDirectory({ fetch: fakeFetch(() => new Response("gone", { status: 410 })) });
    expect(await broken.episodes("173001861")).toBeNull();
  });

  it("names a show for the autocomplete in 100 characters", () => {
    expect(
      showChoiceName({ id: "1", title: "Dan Carlin's Hardcore History", author: "Dan Carlin", feedUrl: "", artwork: "", episodes: 13, genre: "History" })
    ).toBe("🎙️ Dan Carlin's Hardcore History · Dan Carlin · 13 episodes");
    expect(showChoiceName({ id: "1", title: "T".repeat(150), author: "A".repeat(80), feedUrl: "", artwork: "", episodes: 0, genre: "" }).length).toBeLessThanOrEqual(100);
  });
});
