import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { createPodcastDirectory, showChoiceName } from "../../services/podcasts/directory";
import { TokenBucket } from "../../utils/tokenBucket";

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

  // Apple asks for about 20 calls a minute: past that the directory answers as if iTunes were down.
  it("calls iTunes no more often than its budget allows", async () => {
    const fetch = fakeFetch();
    const directory = createPodcastDirectory({ fetch, itunesBudget: new TokenBucket(2, 60_000) });
    expect(await directory.searchShows("one", 5)).toHaveLength(1);
    expect(await directory.searchShows("two", 5)).toHaveLength(1);
    expect(await directory.searchShows("three", 5)).toEqual([]);
    expect(await directory.show("42")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    // What was found stays cached and costs nothing.
    expect(await directory.searchShows("one", 5)).toHaveLength(1);
  });

  it("asks again after a few minutes about a show or words iTunes did not know", async () => {
    let now = 0;
    const known = { value: false };
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      const results = known.value ? [SHOW] : [];
      return json({ resultCount: results.length, results, path: url.pathname });
    });
    const directory = createPodcastDirectory({ fetch, now: () => now });
    expect(await directory.show("173001861")).toBeNull();
    expect(await directory.searchShows("brand new show", 5)).toEqual([]);
    known.value = true;
    now = 4 * 60_000;
    expect(await directory.show("173001861")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    now = 6 * 60_000;
    expect((await directory.show("173001861"))?.id).toBe("173001861");
    expect(await directory.searchShows("brand new show", 5)).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("names a show for the autocomplete in 100 characters", () => {
    expect(
      showChoiceName({ id: "1", title: "Dan Carlin's Hardcore History", author: "Dan Carlin", feedUrl: "", artwork: "", episodes: 13, genre: "History" })
    ).toBe("🎙️ Dan Carlin's Hardcore History · Dan Carlin · 13 episodes");
    expect(showChoiceName({ id: "1", title: "T".repeat(150), author: "A".repeat(80), feedUrl: "", artwork: "", episodes: 0, genre: "" }).length).toBeLessThanOrEqual(100);
  });
});

describe("a show another service names", () => {
  const item = (title: string, date: string) => `<item><title>${title}</title><guid>${title}</guid><pubDate>${date}</pubDate><enclosure url="https://a.example/${encodeURIComponent(title)}.mp3" type="audio/mpeg"/></item>`;
  const feeds: Record<string, string> = {
    old: item("POPÓ - Flow Podcast #357", "Mon, 26 Apr 2021 23:00:00 GMT"),
    live: item("CAIO FÁBIO - Flow #686", "Fri, 25 Dec 2026 23:00:00 GMT") + item("EL SHEREX - Flow #685", "Wed, 23 Dec 2026 23:00:00 GMT"),
    other: item("#ダレハナアーカイブ", "Mon, 21 Dec 2026 05:00:00 GMT")
  };
  const shows = (...list: Array<[number, string, string]>) =>
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "itunes.apple.com") {
        return json({ results: list.map(([collectionId, collectionName, feed]) => ({ ...SHOW, collectionId, collectionName, feedUrl: `https://feeds.example/${feed}` })) });
      }
      return new Response(`<rss><channel><title>x</title>${feeds[url.pathname.slice(1)]}</channel></rss>`);
    });
  // Prod 2026-12-21: iTunes lists the abandoned "Flow Podcast" first, and the episode is in the other one's feed.
  const namesakes = () => createPodcastDirectory({ fetch: shows([1, "Flow Podcast", "old"], [2, "Flow Podcast", "live"], [3, "Fresh Flow Podcast", "other"]) });

  it("is the one of that name whose feed has the episode", async () => {
    expect((await namesakes().episodesOfNamed("Flow Podcast", "EL SHEREX - Flow #685"))?.show.id).toBe("2");
    expect(await namesakes().episodesOfNamed("Flow Podcast", "An episode of nobody's")).toBeNull();
  });

  // Live 2026-12-28: a second "Rotten Mango" feed, not the show's, had published last.
  it("is iTunes' first of that name only when it is the only one, or nothing tells them apart", async () => {
    expect(await namesakes().episodesOfNamed("Flow Podcast")).toBeNull();
    expect((await namesakes().episodesOfNamed("Fresh Flow Podcast"))?.show.id).toBe("3");
    expect((await namesakes().episodesOfNamed("Fresh Flow Podcast", "Tomorrow's episode, not in the feed yet"))?.show.id).toBe("3");
  });

  it("is never a show by another name: iTunes answers with those when it has none", async () => {
    const directory = createPodcastDirectory({ fetch: shows([4, "山崎怜奈の誰かに話したかったこと。", "other"]) });
    expect(await directory.episodesOfNamed("星野源のオールナイトニッポン")).toBeNull();
  });

  it("may carry a longer name there", async () => {
    const directory = createPodcastDirectory({ fetch: shows([5, "The Daily | The New York Times", "live"]) });
    expect((await directory.episodesOfNamed("The Daily", "CAIO FÁBIO - Flow #686"))?.show.id).toBe("5");
    // Another show may hold the same words ("Terror" / "Relatos de Terror"): only an episode tells.
    expect(await directory.episodesOfNamed("The Daily", "An episode of nobody's at all")).toBeNull();
    expect(await directory.episodesOfNamed("The Daily")).toBeNull();
  });

  it("is not told by an episode title any show has", async () => {
    feeds.trailer = item("Trailer", "Fri, 25 Dec 2026 23:00:00 GMT");
    const directory = createPodcastDirectory({ fetch: shows([6, "Flow Radio", "trailer"]) });
    expect(await directory.episodesOfNamed("Flow", "Trailer")).toBeNull();
  });
});
