import { describe, expect, it } from "vitest";
import {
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
    expect(query).toBe(`station:id=${UUID}`);
    expect(query.length).toBeLessThanOrEqual(100);
    expect(parseStationQuery(query)).toEqual({ id: UUID });
  });

  it("treat a uuid typed as the name as that station", () => {
    expect(stationQuery({ name: ` ${UUID} `, country: "DE" })).toBe(`station:id=${UUID}`);
  });

  it("carry words and filters through, whatever characters they hold", () => {
    const query = stationQuery({ name: "Jazz & Blues  FM", country: "Germany", tag: "smooth jazz" });
    expect(parseStationQuery(query)).toEqual({ name: "Jazz & Blues FM", country: "Germany", tag: "smooth jazz" });
    // discord-player hands the extractor the query without its protocol.
    expect(parseStationQuery(query.slice("station:".length))).toEqual({ name: "Jazz & Blues FM", country: "Germany", tag: "smooth jazz" });
  });

  it("allow a filter alone (the most listened station of a country)", () => {
    expect(parseStationQuery(stationQuery({ country: "UY" }))).toEqual({ name: undefined, country: "UY", tag: undefined });
  });

  it("name nothing when empty or when the id is not a uuid", () => {
    expect(parseStationQuery("station:")).toBeNull();
    expect(parseStationQuery("station:id=../../etc")).toBeNull();
  });
});

describe("podcast queries", () => {
  it("name the latest episode of a show", () => {
    expect(podcastQuery({ show: "173001861" })).toBe("podcast:show=173001861");
    expect(parsePodcastQuery("podcast:show=173001861")).toEqual({ show: "173001861", episode: undefined });
  });

  it("carry an episode and how many more to queue, capped", () => {
    const query = podcastQuery({ show: "173001861", episode: "a1b2c3d4e5f6", more: 99 });
    expect(parsePodcastQuery(query)).toEqual({ show: "173001861", episode: "a1b2c3d4e5f6", more: MAX_MORE_EPISODES });
    expect(query.length).toBeLessThanOrEqual(100);
  });

  it("drop a zero or negative count", () => {
    expect(podcastQuery({ show: "1", more: -3 })).toBe("podcast:show=1");
    expect(parsePodcastQuery("podcast:show=1&more=abc")).toEqual({ show: "1", episode: undefined });
  });

  it("keep words for a show or episode typed without picking", () => {
    expect(parsePodcastQuery(podcastQuery({ show: "hardcore history", episode: "mania #4" }))).toEqual({
      show: "hardcore history",
      episode: "mania #4"
    });
  });

  it("need a show", () => {
    expect(parsePodcastQuery("podcast:episode=abc")).toBeNull();
  });
});

describe("source detection", () => {
  it("recognizes both protocols, in queries and on tracks", () => {
    expect(isSourceQuery("station:id=x")).toBe(true);
    expect(isSourceQuery(" Podcast:show=1")).toBe(true);
    expect(isSourceQuery("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isSourceQuery("stationary bike song")).toBe(false);
    // A song typed into /play that happens to start like one still searches YouTube.
    expect(isSourceQuery("Station: Wanna Get Away")).toBe(false);
    expect(isSourceQuery("podcast: joe rogan")).toBe(false);
    expect(isStationTrack({ url: `station:id=${UUID}` })).toBe(true);
    expect(isStationTrack({ url: "https://radio.example/stream" })).toBe(false);
    expect(isPodcastTrack({ url: "podcast:show=1&episode=a" })).toBe(true);
    expect(isPodcastTrack(null)).toBe(false);
  });
});
