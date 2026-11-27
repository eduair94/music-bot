import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  backoffMs,
  cadenceMs,
  DEFAULT_FILTERS,
  filterAllows,
  groupVariants,
  mergeKnown,
  newReleases,
  parseAlbumDates,
  parseAppearsOn,
  parseArtistRef,
  parseArtistSearch,
  parseDiscographyCounts,
  parsePreRelease,
  parseReleaseList,
  isPushEndpointAllowed,
  sanitizeFilters,
  type ReleasePrecision,
  type ReleaseSummary
} from "../../shared/releases";

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "releases", name), "utf8"));

const base: ReleaseSummary = {
  id: "0".repeat(22),
  name: "Song",
  type: "SINGLE",
  date: "2026-11-20T00:00:00Z",
  precision: "DAY",
  cover: { small: null, medium: null, large: null },
  url: `https://open.spotify.com/album/${"0".repeat(22)}`,
  trackCount: 1,
  artists: [{ id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny" }]
};

describe("parseArtistRef", () => {
  it.each([
    ["4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["spotify:artist:4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/artist/4q3ewBCX7sLwd24euuV69X?si=abc", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/intl-es/artist/4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["  4q3ewBCX7sLwd24euuV69X  ", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/album/4q3ewBCX7sLwd24euuV69X", null],
    ["bad bunny", null],
    ["", null]
  ])("%s → %s", (input, id) => expect(parseArtistRef(input)).toBe(id));
});

describe("payload parsers", () => {
  it("parses artist search", () => {
    const [first] = parseArtistSearch(fixture("search-artists.json"));
    expect(first).toMatchObject({ id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", verified: true });
    expect(first.image).toMatch(/^https:\/\/i\.scdn\.co\//);
  });

  it("parses discography counts", () => {
    expect(parseDiscographyCounts(fixture("discography-overview.json"))).toEqual({
      albums: expect.any(Number),
      singles: expect.any(Number),
      compilations: expect.any(Number)
    });
  });

  it("parses singles and albums from both payload roots", () => {
    const singles = parseReleaseList(fixture("artist-singles.json"));
    expect(singles).toHaveLength(3);
    expect(singles[0]).toMatchObject({
      type: "SINGLE",
      precision: "DAY",
      url: expect.stringMatching(/^https:\/\/open\.spotify\.com\/album\/[0-9A-Za-z]{22}$/)
    });
    expect(singles[0].cover.large).toMatch(/^https:/);
    expect(parseReleaseList(fixture("artist-albums.json"))[0].type).toBe("ALBUM");
  });

  it("parses appears-on without dates", () => {
    const feats = parseAppearsOn(fixture("artist-appears-on.json"));
    expect(feats.length).toBeGreaterThan(0);
    expect(feats[0].date).toBeNull();
    expect(feats[0].artists[0].name).toBeTruthy();
  });

  it("parses the album dates batch", () => {
    expect(parseAlbumDates(fixture("albums-batch.json")).get("6Zk9W9Ab3CnhttW5nBOUnY")).toEqual({
      date: "2023-08-25",
      precision: "DAY",
      type: "ALBUM",
      trackCount: 12
    });
  });

  it("never throws on junk", () => {
    for (const junk of [null, undefined, 42, "x", {}, { data: null }, []]) {
      expect(parseArtistSearch(junk)).toEqual([]);
      expect(parseReleaseList(junk)).toEqual([]);
      expect(parseAppearsOn(junk)).toEqual([]);
      expect(parseDiscographyCounts(junk)).toBeNull();
      expect(parsePreRelease(junk)).toBeNull();
      expect(parseAlbumDates(junk).size).toBe(0);
    }
  });
});

describe("newReleases", () => {
  const now = new Date("2026-11-27T12:00:00Z");
  const rel = (id: string, date: string | null, precision: ReleasePrecision | null = "DAY"): ReleaseSummary => ({ ...base, id, date, precision });

  it("returns unseen releases dated within 21 days", () => {
    expect(newReleases([], [rel("a".repeat(22), "2026-11-20T00:00:00Z")], now)).toHaveLength(1);
  });
  it("ignores known ids", () => {
    expect(newReleases(["a".repeat(22)], [rel("a".repeat(22), "2026-11-20T00:00:00Z")], now)).toHaveLength(0);
  });
  it("ignores unseen but old releases (catalog re-sort)", () => {
    expect(newReleases([], [rel("b".repeat(22), "2026-10-01T00:00:00Z")], now)).toHaveLength(0);
  });
  it("counts future-dated releases as new", () => {
    expect(newReleases([], [rel("c".repeat(22), "2026-12-05T00:00:00Z")], now)).toHaveLength(1);
  });
  it("treats YEAR precision in the current year as new and undated as not new", () => {
    expect(newReleases([], [rel("d".repeat(22), "2026-01-01T00:00:00Z", "YEAR")], now)).toHaveLength(1);
    expect(newReleases([], [rel("e".repeat(22), null, null)], now)).toHaveLength(0);
  });
});

describe("filterAllows", () => {
  it("maps types and features", () => {
    expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "EP" }, "release")).toBe(true);
    expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "COMPILATION" }, "release")).toBe(false);
    expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "SINGLE" }, "feature")).toBe(false);
    expect(filterAllows({ ...DEFAULT_FILTERS, features: true }, { ...base, type: "SINGLE" }, "feature")).toBe(true);
    expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "ALBUM" }, "prerelease")).toBe(true);
    expect(filterAllows({ ...DEFAULT_FILTERS, albums: false }, { ...base, type: "ALBUM" }, "prerelease")).toBe(false);
  });
});

describe("helpers", () => {
  it("groups clean/explicit/deluxe variants of one artist and date", () => {
    const g = groupVariants([
      { ...base, id: "1".repeat(22), name: "Song" },
      { ...base, id: "2".repeat(22), name: "Song (Explicit)" },
      { ...base, id: "3".repeat(22), name: "Other" }
    ]);
    expect(g).toHaveLength(2);
    expect(g[0].primary.id).toBe("1".repeat(22));
    expect(g[0].variants.map((v) => v.id)).toEqual(["2".repeat(22)]);
  });

  it("mergeKnown keeps newest first, unique, capped", () => {
    expect(mergeKnown(["a", "b"], ["c", "a"], 3)).toEqual(["c", "a", "b"]);
  });

  it("cadence stretches with follows", () => {
    expect(cadenceMs(100, 6)).toBe(30 * 60_000);
    expect(cadenceMs(500, 6)).toBeCloseTo((500 / 6) * 60_000, -3);
  });

  it("backoff doubles and caps at 6 h", () => {
    expect(backoffMs(1)).toBe(10 * 60_000);
    expect(backoffMs(20)).toBe(6 * 3600_000);
  });

  it("sanitizeFilters drops junk", () => {
    expect(sanitizeFilters({ albums: false, evil: true, singles: "yes" })).toEqual({ ...DEFAULT_FILTERS, albums: false });
    expect(sanitizeFilters(null)).toEqual(DEFAULT_FILTERS);
  });
});

describe("isPushEndpointAllowed", () => {
  it.each([
    ["https://fcm.googleapis.com/fcm/send/abc", true],
    ["https://updates.push.services.mozilla.com/wpush/v2/abc", true],
    ["https://wns2-bl2p.notify.windows.com/w/?token=abc", true],
    ["https://web.push.apple.com/abc", true],
    ["https://169.254.169.254/latest/meta-data", false],
    ["https://localhost:9090/api/selftest", false],
    ["https://evil.example.com/fcm.googleapis.com", false],
    ["https://fcm.googleapis.com.evil.com/x", false],
    ["http://fcm.googleapis.com/fcm/send/abc", false],
    ["not a url", false]
  ])("%s → %s", (url, ok) => expect(isPushEndpointAllowed(url)).toBe(ok));
});
