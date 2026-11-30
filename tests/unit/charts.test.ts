import { describe, expect, it } from "vitest";
import {
  CHART_MARKETS,
  chartRowToSong,
  chartTitle,
  chartUrl,
  clampChartSize,
  flagOf,
  largeCover,
  marketByCode,
  marketForLocale,
  parseChartUrl,
  searchMarkets
} from "../../services/charts";
import { creditsOf, nextConcertOf, pitchName, searchHits } from "../../services/songInfo";

describe("chart markets", () => {
  it("has Global plus 72 markets, unique codes and slugs", () => {
    expect(CHART_MARKETS[0].code).toBe("global");
    expect(CHART_MARKETS).toHaveLength(73);
    expect(new Set(CHART_MARKETS.map((m) => m.code)).size).toBe(73);
    expect(new Set(CHART_MARKETS.map((m) => m.slug)).size).toBe(73);
  });

  it("maps Discord locales to markets", () => {
    expect(marketForLocale("es-ES")?.code).toBe("es");
    expect(marketForLocale("pt-BR")?.code).toBe("br");
    expect(marketForLocale("en-US")?.code).toBe("us");
    expect(marketForLocale("en-GB")?.code).toBe("gb");
    expect(marketForLocale("ja")?.code).toBe("jp");
    expect(marketForLocale("es-419")).toBeNull();
    expect(marketForLocale("zh-CN")).toBeNull();
    expect(marketForLocale(null)).toBeNull();
  });

  it("finds markets by code, English or local name", () => {
    expect(searchMarkets("arg")[0].code).toBe("ar");
    expect(searchMarkets("us")[0].code).toBe("us");
    expect(searchMarkets("estados", "es-ES")[0].code).toBe("us");
    expect(searchMarkets("zzzz")).toEqual([]);
  });

  it("draws flags", () => {
    expect(flagOf("ar")).toBe("🇦🇷");
    expect(flagOf("global")).toBe("🌍");
  });
});

describe("chart links", () => {
  it("builds and parses chart URLs on our API's site", () => {
    expect(chartUrl("ar")).toBe("https://spotify.checkleaked.cc/charts/argentina");
    expect(chartUrl("us", "viral")).toBe("https://spotify.checkleaked.cc/charts/united-states/viral");
    expect(chartUrl("global", "top", 20)).toBe("https://spotify.checkleaked.cc/charts/global?top=20");

    const parsed = parseChartUrl(new URL("https://spotify.checkleaked.cc/charts/argentina?top=20"));
    expect(parsed).toMatchObject({ market: { code: "ar" }, kind: "top", size: 20 });
    expect(parseChartUrl(new URL("https://spotify.checkleaked.cc/es/charts/mx/viral"))).toMatchObject({ market: { code: "mx" }, kind: "viral", size: 50 });
    expect(parseChartUrl(new URL("https://spotify.checkleaked.cc/charts/atlantis"))).toBeNull();
    expect(parseChartUrl(new URL("https://example.com/charts/argentina"))).toBeNull();
  });

  it("clamps sizes (Top up to 100, Viral 50)", () => {
    expect(clampChartSize("top", 500)).toBe(100);
    expect(clampChartSize("top")).toBe(50);
    expect(clampChartSize("viral", 80)).toBe(50);
    expect(clampChartSize("top", 0)).toBe(1);
  });

  it("turns chart rows into songs with the large cover", () => {
    const row = {
      chartEntryData: { currentRank: 1 },
      trackMetadata: {
        trackName: "Vuelve",
        displayImageUri: "https://i.scdn.co/image/ab67616d00001e028bd101bb88ef3b3ebd0149c7",
        artists: [{ name: "Anuel AA" }, { name: "X" }],
      },
    };
    expect(chartRowToSong(row)).toEqual({
      title: "Vuelve",
      artist: "Anuel AA, X",
      durationSec: null,
      thumbnail: "https://i.scdn.co/image/ab67616d0000b2738bd101bb88ef3b3ebd0149c7",
    });
    expect(chartRowToSong({})).toBeNull();
    expect(largeCover(null)).toBeNull();
    expect(chartTitle(marketByCode("ar")!, "top", 50)).toBe("Spotify Top 50 · Argentina");
    expect(chartTitle(marketByCode("global")!, "viral", 50)).toBe("Spotify Viral 50 · Global");
  });
});

describe("songInfo parsing", () => {
  it("reads Spotify search rows", () => {
    const hits = searchHits({
      tracks: [
        {
          data: {
            id: "4PTG",
            name: "Never Gonna Give You Up",
            artists: { items: [{ uri: "spotify:artist:0gxyHStUsqpMadRV0Di1Qt", profile: { name: "Rick Astley" } }] },
            albumOfTrack: { name: "Whenever You Need Somebody", coverArt: { sources: [{ url: "s", width: 64 }, { url: "l", width: 640 }] } },
            duration: { totalMilliseconds: 213573 },
            playability: { playable: true },
          },
        },
        { data: { id: "x", name: "Gone", playability: { playable: false } } },
      ],
    });
    expect(hits).toEqual([
      {
        id: "4PTG",
        title: "Never Gonna Give You Up",
        artists: [{ id: "0gxyHStUsqpMadRV0Di1Qt", name: "Rick Astley" }],
        album: "Whenever You Need Somebody",
        cover: "l",
        durationSec: 214,
      },
    ]);
  });

  it("splits credits into writers and producers", () => {
    const credits = creditsOf({
      roleCredits: [
        { roleTitle: "Performers", artists: [{ name: "Rick Astley" }] },
        { roleTitle: "Writers", artists: [{ name: "Mike Stock" }, { name: "Matt Aitken" }] },
        { roleTitle: "Producers", artists: [{ name: "Pete Waterman" }] },
      ],
    });
    expect(credits).toEqual({ writers: ["Mike Stock", "Matt Aitken"], producers: ["Pete Waterman"] });
  });

  it("picks the next upcoming concert", () => {
    const now = Date.parse("2026-11-30T00:00:00Z");
    const concert = nextConcertOf(
      {
        data: {
          concerts: [
            { title: "Old", startDateIsoString: "2026-01-01T00:00Z", city: "A" },
            { title: "Later", startDateIsoString: "2027-05-28T18:00+01:00", city: "Halifax" },
            { title: "Soon", startDateIsoString: "2026-12-09T18:45Z", city: "London", shareUrl: "https://open.spotify.com/concert/x" },
          ],
        },
      },
      now
    );
    expect(concert).toEqual({ title: "Soon", date: "2026-12-09T18:45Z", city: "London", url: "https://open.spotify.com/concert/x" });
    expect(nextConcertOf(null, now)).toBeNull();
  });

  it("names keys", () => {
    expect(pitchName(0)).toBe("C");
    expect(pitchName(8)).toBe("G♯/A♭");
    expect(pitchName(-1)).toBeNull();
  });
});
