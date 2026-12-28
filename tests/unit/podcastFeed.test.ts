import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  episodeChoiceName,
  episodeKey,
  episodesMatching,
  findEpisode,
  followingEpisodes,
  isEpisodeKey,
  parseDuration,
  parseFeed,
  type Episode
} from "../../services/podcasts/feed";

const XML = readFileSync(join(__dirname, "../fixtures/podcasts/feed.xml"), "utf8");

describe("parseDuration", () => {
  it("reads every form itunes:duration takes", () => {
    expect(parseDuration("04:01:20")).toBe((4 * 3600 + 60 + 20) * 1000);
    expect(parseDuration("12:05")).toBe((12 * 60 + 5) * 1000);
    expect(parseDuration("3725")).toBe(3725 * 1000);
    expect(parseDuration("3725.6")).toBe(3725 * 1000);
    expect(parseDuration("")).toBe(0);
    expect(parseDuration("about an hour")).toBe(0);
  });
});

describe("parseFeed", () => {
  const feed = parseFeed(XML);

  it("reads the show's title and keeps only episodes with audio, newest first", () => {
    expect(feed.title).toBe("Dan Carlin's Hardcore History");
    expect(feed.episodes.map((e) => e.title)).toEqual([
      "Bonus: Q&A with Dan & friends",
      "Show 74 - Mania for Subjugation IV",
      "Show 73 - Mania for Subjugation III"
    ]);
  });

  it("reads each episode's audio, date, length and art", () => {
    const [bonus, latest] = feed.episodes;
    expect(bonus).toMatchObject({
      audioUrl: "https://cdn.example.com/bonus.mp3?x=1&y=2",
      durationMs: 3725 * 1000,
      image: "https://cdn.example.com/bonus.jpg",
      key: episodeKey("bonus-qa-2026")
    });
    expect(bonus.published?.toISOString()).toBe("2026-12-14T09:00:00.000Z");
    expect(latest).toMatchObject({
      audioUrl: "https://dts.podtrac.com/redirect.mp3/traffic.libsyn.com/dancarlinhh/dchha74_Mania_for_Subjugation_IV.mp3",
      durationMs: (4 * 3600 + 60 + 20) * 1000
    });
    expect(latest.image).toMatch(/^https:\/\/static\.libsyn\.com\//);
  });

  it("uses the show's art (https only) for an episode without its own", () => {
    const xml = XML.replace(/<itunes:image href="https:\/\/static[^"]*"><\/itunes:image>/g, "");
    // The show's art is plain http here: Discord would not show it.
    expect(parseFeed(xml).episodes[1].image).toBe("");
    expect(parseFeed(xml.replace(/http:\/\/www\.dancarlin\.com\/graphics/g, "https://www.dancarlin.com/graphics")).episodes[1].image).toBe(
      "https://www.dancarlin.com/graphics/DC_HH_iTunes.jpg"
    );
  });

  it("keeps the episodes found in a feed cut short", () => {
    const cut = XML.slice(0, XML.indexOf("Show 73"));
    expect(parseFeed(cut).episodes.map((e) => e.title)).toEqual(["Bonus: Q&A with Dan & friends", "Show 74 - Mania for Subjugation IV"]);
  });

  it("is empty for something that is not a feed", () => {
    expect(parseFeed("<html><body>Not found</body></html>")).toEqual({ title: "", image: "", episodes: [] });
  });

  it("gives every episode a stable key short enough for an autocomplete value", () => {
    for (const episode of feed.episodes) expect(episode.key).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set(feed.episodes.map((e) => e.key)).size).toBe(feed.episodes.length);
    expect(parseFeed(XML).episodes[0].key).toBe(feed.episodes[0].key);
  });
});

// A feed is read on the event loop that plays every server's audio: a broken or
// hostile one must cost milliseconds, never seconds (the review measured 12 s
// for 480 KB of unclosed <item>s with the old regular expressions).
describe("parseFeed on broken or hostile feeds", () => {
  const HEAD = '<?xml version="1.0"?><rss><channel><title>Show</title>';
  const ITEM = (n: number) =>
    `<item><title>Ep ${n}</title><guid>g${n}</guid><enclosure url="https://x.example/${n}.mp3" type="audio/mpeg"/></item>`;
  const timed = (xml: string) => {
    const started = performance.now();
    const feed = parseFeed(xml);
    return { feed, ms: performance.now() - started };
  };

  it.each([
    ["4 MB of items that never close", HEAD + "<item><title>x".repeat(300_000)],
    ["tags that never close", HEAD + "<item><title>" + "<".repeat(200_000) + "</title></item>"],
    ["an image and titles that never close", '<rss><channel><image><title>' + "<title>".repeat(200_000)],
    ["attributes that never end", HEAD + "<item>" + '<enclosure url="'.repeat(100_000) + "</item>"],
    ["entities that never end", HEAD + "<item><title>" + "&amp".repeat(200_000) + "</title></item>"]
  ])("reads %s in well under a second", (_name, xml) => {
    const { ms } = timed(xml);
    expect(ms).toBeLessThan(100);
  });

  it("skips an item too big to be an episode and reads the ones after it", () => {
    const huge = `<item><title>${"x".repeat(200_000)}</title><enclosure url="https://x.example/big.mp3" type="audio/mpeg"/></item>`;
    const { feed } = timed(HEAD + ITEM(1) + huge + ITEM(2) + "</channel></rss>");
    expect(feed.episodes.map((e) => e.title)).toEqual(["Ep 1", "Ep 2"]);
  });

  it("keeps the items read before a feed is cut off", () => {
    const { feed } = timed(HEAD + ITEM(1) + ITEM(2) + "<item><title>Ep 3</title><enclosure url=");
    expect(feed.episodes.map((e) => e.title)).toEqual(["Ep 1", "Ep 2"]);
  });

  it("stops after a bounded number of items", () => {
    const { feed, ms } = timed(HEAD + "<item></item>".repeat(200_000) + ITEM(1));
    expect(feed.episodes).toEqual([]);
    expect(ms).toBeLessThan(100);
  });
});

describe("choosing episodes", () => {
  const ep = (n: number): Episode => ({ key: `k${n}`, title: `Episode ${n}`, audioUrl: `https://x/${n}.mp3`, published: new Date(2026, 0, n), durationMs: 0, image: "" });
  // Newest first, as parseFeed returns them.
  const episodes = [ep(5), ep(4), ep(3), ep(2), ep(1)];

  it("continues in release order after an older episode", () => {
    expect(followingEpisodes(episodes, 3, 2).map((e) => e.title)).toEqual(["Episode 3", "Episode 4"]);
    expect(followingEpisodes(episodes, 1, 5).map((e) => e.title)).toEqual(["Episode 5"]);
  });

  it("goes back to older ones after the latest", () => {
    expect(followingEpisodes(episodes, 0, 2).map((e) => e.title)).toEqual(["Episode 4", "Episode 3"]);
    expect(followingEpisodes(episodes, 0, 0)).toEqual([]);
  });

  it("finds an episode by key, else by the words of its title, else the latest", () => {
    expect(findEpisode(episodes, "k3")).toBe(2);
    expect(findEpisode(episodes, "episode 2")).toBe(3);
    expect(findEpisode(episodes, "EPISODE   4")).toBe(1);
    expect(findEpisode(episodes, undefined)).toBe(0);
    expect(findEpisode(episodes, "nothing like it")).toBe(-1);
    expect(findEpisode([], undefined)).toBe(-1);
    // The later "Chapter IV" comes first and holds the words "Chapter I".
    const chapters = [ep(9), ep(8), ep(7)].map((e, i) => ({ ...e, title: ["S-Town - Chapter IV", "S-Town - Chapter II", "S-Town - Chapter I"][i] }));
    expect(findEpisode(chapters, "s-town - chapter i")).toBe(2);
  });

  it("lists the episodes whose title holds what was typed, newest first", () => {
    expect(episodesMatching(episodes, "", 2).map((e) => e.title)).toEqual(["Episode 5", "Episode 4"]);
    expect(episodesMatching(episodes, " EPISODE  3", 5).map((e) => e.title)).toEqual(["Episode 3"]);
    expect(episodesMatching(episodes, "bonus", 5)).toEqual([]);
  });

  it("tells an episode key from words", () => {
    expect(isEpisodeKey(episodeKey("guid-1"))).toBe(true);
    expect(isEpisodeKey("episode 3")).toBe(false);
    expect(isEpisodeKey(undefined)).toBe(false);
  });

  it("names an episode with its date and length in 100 characters", () => {
    const named = episodeChoiceName({ ...ep(5), title: "A".repeat(200), durationMs: 3_725_000, published: new Date(Date.UTC(2026, 6, 31, 12)) });
    expect(named.length).toBeLessThanOrEqual(100);
    expect(named).toMatch(/· 2026-07-31 · 1:02:05$/);
    expect(episodeChoiceName({ ...ep(1), published: null })).toBe("🎙️ Episode 1");
  });
});
