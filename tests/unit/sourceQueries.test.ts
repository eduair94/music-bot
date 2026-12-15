import { describe, expect, it } from "vitest";
import {
  fitsLengthLimit,
  isLiveTrack,
  lengthRefusal,
  isPodcastTrack,
  isSourceQuery,
  isStationTrack,
  MAX_MORE_EPISODES,
  parsePodcastQuery,
  parseStationQuery,
  podcastQuery,
  stationQuery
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
