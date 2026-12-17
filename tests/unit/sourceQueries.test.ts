import { describe, expect, it } from "vitest";
import {
  fitsLengthLimit,
  hasOwnExtractor,
  isLiveStream,
  isLiveTrack,
  lengthRefusal,
  isPodcastTrack,
  isSourceQuery,
  isStationTrack,
  MAX_MORE_EPISODES,
  parsePodcastQuery,
  parseStationQuery,
  ownExtractorOf,
  podcastQuery,
  sourceQueryTypeOf,
  sourceSearchEngine,
  stationQuery,
  unknownLengthKind
} from "../../services/sourceQueries";

const UUID = "d28420a4-eccf-47a2-ace1-088c7e7cb7e0";

describe("station queries", () => {
  it("name a station by its uuid, short enough for an autocomplete value", () => {
    const query = stationQuery({ id: UUID.toUpperCase() });
    expect(query).toBe(`bypass-station:id=${UUID}`);
    expect(query.length).toBeLessThanOrEqual(100);
    expect(parseStationQuery(query)).toEqual({ id: UUID });
  });

  it("treat a uuid typed as the name as that station", () => {
    expect(stationQuery({ name: ` ${UUID} `, country: "DE" })).toBe(`bypass-station:id=${UUID}`);
  });

  it("carry words and filters through, whatever characters they hold", () => {
    const query = stationQuery({ name: "Jazz & Blues  FM", country: "Germany", tag: "smooth jazz" });
    expect(parseStationQuery(query)).toEqual({ name: "Jazz & Blues FM", country: "Germany", tag: "smooth jazz" });
    // Read without its prefix too.
    expect(parseStationQuery(query.slice("bypass-station:".length))).toEqual({ name: "Jazz & Blues FM", country: "Germany", tag: "smooth jazz" });
  });

  it("allow a filter alone (the most listened station of a country)", () => {
    expect(parseStationQuery(stationQuery({ country: "UY" }))).toEqual({ name: undefined, country: "UY", tag: undefined });
  });

  it("name nothing when empty or when the id is not a uuid", () => {
    expect(parseStationQuery("bypass-station:")).toBeNull();
    expect(parseStationQuery("bypass-station:id=../../etc")).toBeNull();
  });
});

describe("station filters", () => {
  it("carry a state and a random pick through", () => {
    const query = stationQuery({ state: " Buenos  Aires ", country: "AR", random: true });
    expect(query).toBe("bypass-station:country=AR&state=Buenos+Aires&random=1");
    expect(parseStationQuery(query)).toEqual({ country: "AR", state: "Buenos Aires", random: true, name: undefined, tag: undefined });
  });

  it("name a random station of anywhere with no filter at all", () => {
    expect(parseStationQuery(stationQuery({ random: true }))).toMatchObject({ random: true });
    expect(isSourceQuery(stationQuery({ state: "Texas" }))).toBe(true);
  });

  it("ignore a random flag that is not exactly 1", () => {
    expect(parseStationQuery("bypass-station:random=yes")).toBeNull();
  });
});

describe("podcast queries", () => {
  it("name the latest episode of a show", () => {
    expect(podcastQuery({ show: "173001861" })).toBe("bypass-podcast:show=173001861");
    expect(parsePodcastQuery("bypass-podcast:show=173001861")).toEqual({ show: "173001861", episode: undefined });
  });

  it("carry an episode and how many more to queue, capped", () => {
    const query = podcastQuery({ show: "173001861", episode: "a1b2c3d4e5f6", more: 99 });
    expect(parsePodcastQuery(query)).toEqual({ show: "173001861", episode: "a1b2c3d4e5f6", more: MAX_MORE_EPISODES });
    expect(query.length).toBeLessThanOrEqual(100);
  });

  it("drop a zero or negative count", () => {
    expect(podcastQuery({ show: "1", more: -3 })).toBe("bypass-podcast:show=1");
    expect(parsePodcastQuery("bypass-podcast:show=1&more=abc")).toEqual({ show: "1", episode: undefined });
  });

  it("keep words for a show or episode typed without picking", () => {
    expect(parsePodcastQuery(podcastQuery({ show: "hardcore history", episode: "mania #4" }))).toEqual({
      show: "hardcore history",
      episode: "mania #4"
    });
  });

  it("need a show", () => {
    expect(parsePodcastQuery("bypass-podcast:episode=abc")).toBeNull();
  });
});

describe("source detection", () => {
  it("recognizes both protocols, in queries and on tracks", () => {
    expect(isSourceQuery("bypass-station:id=x")).toBe(true);
    expect(isSourceQuery(" Bypass-Podcast:show=1")).toBe(true);
    expect(isSourceQuery("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isSourceQuery("stationary bike song")).toBe(false);
    // A song typed into /play that happens to start like one still searches YouTube.
    expect(isSourceQuery("Station: Wanna Get Away")).toBe(false);
    expect(isSourceQuery("podcast: joe rogan")).toBe(false);
    expect(isSourceQuery("station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf")).toBe(false);
    expect(isStationTrack({ url: `bypass-station:id=${UUID}` })).toBe(true);
    expect(isStationTrack({ url: "https://radio.example/stream" })).toBe(false);
    expect(isPodcastTrack({ url: "bypass-podcast:show=1&episode=a" })).toBe(true);
    expect(isPodcastTrack(null)).toBe(false);
  });
});

describe("which extractor plays a query", () => {
  it("send station and podcast queries to their own extractors", () => {
    expect(ownExtractorOf(`bypass-station:id=${UUID}`)).toBe("com.bypass.stations");
    expect(sourceSearchEngine("bypass-podcast:show=1")).toBe("ext:com.bypass.podcasts");
    expect(sourceQueryTypeOf("bypass-podcast:show=1")).toBe("bypassPodcast");
  });

  it("send a page of a yt-dlp site to the site extractor", () => {
    for (const url of ["https://artist.bandcamp.com/track/song", "https://www.twitch.tv/monstercat", "https://player.vimeo.com/video/76979871", "https://www.mixcloud.com/dj/mix/"]) {
      expect(sourceSearchEngine(url)).toBe("ext:com.bypass.sites");
      expect(sourceQueryTypeOf(url)).toBe("bypassSite");
    }
  });

  it("send any other web link to the direct audio extractor, whatever its extension", () => {
    for (const url of ["https://example.com/song.mp3", "https://radio.example:8000/live", "https://example.com/list.pls?x=1"]) {
      expect(sourceSearchEngine(url)).toBe("ext:com.bypass.webaudio");
      expect(sourceQueryTypeOf(url)).toBe("bypassWebAudio");
    }
  });

  it("leave searches and the links of YouTube, SoundCloud and the matched services to discord-player", () => {
    for (const text of ["never gonna give you up", "https://youtu.be/dQw4w9WgXcQ", "https://soundcloud.com/a/b", "https://open.spotify.com/track/x", "https://tidal.com/track/1", "ftp://example.com/a.mp3"]) {
      expect(hasOwnExtractor(text)).toBe(false);
      expect(sourceSearchEngine(text)).toBeNull();
      expect(sourceQueryTypeOf(text)).toBeNull();
    }
    expect(ownExtractorOf(null)).toBeNull();
  });
});

describe("length of a source's tracks", () => {
  const episode = (durationMS: number) => ({ url: "bypass-podcast:show=1&episode=a", durationMS });
  const station = { url: `bypass-station:id=${UUID}`, durationMS: 0 };
  const song = (durationMS: number) => ({ url: "https://www.youtube.com/watch?v=abc", durationMS });

  it("calls a station or a song with no length live, never an episode whose feed gave none", () => {
    expect(isLiveTrack(station)).toBe(true);
    expect(isLiveTrack(song(0))).toBe(true);
    expect(isLiveTrack(episode(0))).toBe(false);
    expect(isLiveTrack(song(1000))).toBe(false);
  });

  // A Bandcamp album lists its songs without lengths; only a live channel has no end.
  it("calls a site's page live only when it is a live channel", () => {
    expect(isLiveTrack({ url: "https://artist.bandcamp.com/track/song", durationMS: 0 })).toBe(false);
    expect(isLiveTrack({ url: "https://www.twitch.tv/videos/123456", durationMS: 0 })).toBe(false);
    expect(isLiveTrack({ url: "https://www.twitch.tv/monstercat", durationMS: 0 })).toBe(true);
  });

  it("counts as a live stream only live audio Bypass plays itself, not a YouTube live video", () => {
    expect(isLiveStream(station)).toBe(true);
    expect(isLiveStream({ url: "https://www.twitch.tv/monstercat", durationMS: 0 })).toBe(true);
    expect(isLiveStream({ url: "https://radio.example:8000/live", durationMS: 0 })).toBe(true);
    expect(isLiveStream(song(0))).toBe(false);
    expect(isLiveStream({ url: "https://radio.example/a.mp3", durationMS: 1000 })).toBe(false);
  });

  it("words an unknown length as an episode only when every track is one", () => {
    expect(unknownLengthKind([episode(0), episode(0)])).toBe("episode");
    expect(unknownLengthKind([episode(0), { url: "https://artist.bandcamp.com/track/song", durationMS: 0 }])).toBe("recording");
  });

  // An episode of unknown length could be hours long: a server that limits length cannot let it through unchecked.
  it("lets through a server's length limit what fits, live audio, and no episode of unknown length", () => {
    expect(fitsLengthLimit(song(60_000), 120_000)).toBe(true);
    expect(fitsLengthLimit(song(180_000), 120_000)).toBe(false);
    expect(fitsLengthLimit(station, 120_000)).toBe(true);
    expect(fitsLengthLimit(episode(60_000), 120_000)).toBe(true);
    expect(fitsLengthLimit(episode(0), 120_000)).toBe(false);
    expect(fitsLengthLimit(episode(0), 0)).toBe(true);
  });

  it("says a refusal is about an unknown length only when every track refused is such an episode", () => {
    expect(lengthRefusal([episode(0), episode(0)])).toBe("unknownLength");
    expect(lengthRefusal([episode(0), song(180_000)])).toBe("tooLong");
    expect(lengthRefusal([])).toBe("tooLong");
  });
});
