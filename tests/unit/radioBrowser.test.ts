import { describe, expect, it, vi } from "vitest";
import search from "../fixtures/stations/search.json";
import { createRadioBrowser, stationChoiceName, toStation } from "../../services/stations/radioBrowser";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fetch that answers the server list and then whatever `routes` says for a path. */
function fakeFetch(routes: (url: URL) => Response | Promise<Response>, servers = [{ name: "de1.api.radio-browser.info" }, { name: "fi1.api.radio-browser.info" }]) {
  return vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "all.api.radio-browser.info" && url.pathname === "/json/servers") return json(servers);
    return routes(url);
  });
}

describe("toStation", () => {
  it("keeps a working https station with what the autocomplete and panel show", () => {
    expect(toStation(search[0])).toEqual({
      id: "ef07dbb2-1176-4b09-bb87-9e841300c3cf",
      name: "Smooth Jazz Lounge",
      streamUrl: "https://radio4.vip-radios.fm:18060/stream-128kmp3-SmoothJazzLounge",
      homepage: "https://www.vip-radios.fm/station/smooth-jazz-lounge",
      favicon: "https://www.vip-radios.fm/favicon.ico",
      country: "Brazil",
      countryCode: "BR",
      tags: ["jazz", "smooth jazz", "smooth lounge"],
      codec: "MP3",
      bitrate: 128
    });
  });

  it("skips plain http, failed checks and HLS playlists", () => {
    expect(toStation(search[1])).toBeNull(); // http only
    expect(toStation(search[2])).toBeNull(); // lastcheckok 0
    expect(toStation(search[4])).toBeNull(); // hls
  });

  it("drops a logo Discord cannot show (SVG, http)", () => {
    expect(toStation(search[5])?.favicon).toBe("");
  });

  it("is null for anything that is not a station", () => {
    expect(toStation(null)).toBeNull();
    expect(toStation({ name: "x" })).toBeNull();
  });
});

describe("stationChoiceName", () => {
  it("names the station with country, genre and bitrate in 100 characters", () => {
    expect(stationChoiceName(toStation(search[0])!)).toBe("📻 Smooth Jazz Lounge · Brazil · jazz · 128 kbps");
    const long = stationChoiceName(toStation(search[3])!);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long).toMatch(/· Germany · ambient · 192 kbps$/);
  });
});

describe("the radio-browser client", () => {
  it("searches one of the listed servers with our User-Agent and filters, and keeps only playable stations", async () => {
    const fetch = fakeFetch(() => json(search));
    const api = createRadioBrowser({ fetch, random: () => 0 });
    const found = await api.search({ name: "jazz", country: "br", tag: "smooth" }, 10);
    expect(found.map((s) => s.name)).toEqual(["Smooth Jazz Lounge", search[3].name, "Instrumental Jazz"]);

    const call = fetch.mock.calls.find(([u]) => String(u).includes("/stations/search"))!;
    const url = new URL(String(call[0]));
    expect(url.hostname).toMatch(/\.api\.radio-browser\.info$/);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      name: "jazz",
      countrycode: "BR",
      tag: "smooth",
      hidebroken: "true",
      is_https: "true",
      order: "clickcount",
      reverse: "true"
    });
    expect((call[1]?.headers as Record<string, string>)["User-Agent"]).toMatch(/^BypassMusicBot/);
  });

  it("filters by country name when it is not a code", async () => {
    const fetch = fakeFetch(() => json([]));
    await createRadioBrowser({ fetch }).search({ country: "Uruguay" }, 5);
    const url = new URL(String(fetch.mock.calls.find(([u]) => String(u).includes("/stations/search"))![0]));
    expect(url.searchParams.get("country")).toBe("Uruguay");
    expect(url.searchParams.has("countrycode")).toBe(false);
  });

  it("caches a search", async () => {
    const fetch = fakeFetch(() => json(search));
    const api = createRadioBrowser({ fetch });
    await api.search({ name: "jazz" }, 10);
    await api.search({ name: "JAZZ " }, 10);
    expect(fetch.mock.calls.filter(([u]) => String(u).includes("/stations/search"))).toHaveLength(1);
  });

  it("tries the next server when one fails", async () => {
    const hosts: string[] = [];
    const fetch = fakeFetch((url) => {
      hosts.push(url.hostname);
      return hosts.length === 1 ? json({ error: "down" }, 503) : json([search[0]]);
    });
    const found = await createRadioBrowser({ fetch, random: () => 0 }).byId("ef07dbb2-1176-4b09-bb87-9e841300c3cf");
    expect(found?.name).toBe("Smooth Jazz Lounge");
    expect(new Set(hosts).size).toBe(2);
  });

  it("falls back to the round-robin name when the server list is down", async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/json/servers") throw new Error("offline");
      return json([search[0]]);
    });
    await createRadioBrowser({ fetch }).search({ name: "smooth" }, 5);
    expect(String(fetch.mock.calls.at(-1)![0])).toMatch(/^https:\/\/all\.api\.radio-browser\.info\/json\/stations\/search/);
  });

  it("finds nothing (instead of throwing) when every server is down", async () => {
    const fetch = fakeFetch(() => Promise.reject(new Error("offline")));
    expect(await createRadioBrowser({ fetch }).search({ name: "x" }, 5)).toEqual([]);
    expect(await createRadioBrowser({ fetch }).byId("ef07dbb2-1176-4b09-bb87-9e841300c3cf")).toBeNull();
  });

  it("registers a play as a click, once per call, never throwing", async () => {
    const fetch = fakeFetch(() => json({ ok: true }));
    await createRadioBrowser({ fetch }).click("ef07dbb2-1176-4b09-bb87-9e841300c3cf");
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/json/url/ef07dbb2-1176-4b09-bb87-9e841300c3cf"))).toBe(true);
    await expect(createRadioBrowser({ fetch: fakeFetch(() => Promise.reject(new Error("x"))) }).click("id")).resolves.toBeUndefined();
  });

  it("lists countries and genres for the filters, filtered by what is typed", async () => {
    const fetch = fakeFetch((url) =>
      url.pathname.startsWith("/json/countries")
        ? json([{ name: "Germany", iso_3166_1: "DE", stationcount: 6754 }, { name: "Uruguay", iso_3166_1: "UY", stationcount: 80 }])
        : json([{ name: "jazz", stationcount: 3000 }, { name: "smooth jazz", stationcount: 600 }, { name: "rock", stationcount: 5000 }])
    );
    const api = createRadioBrowser({ fetch });
    expect(await api.countries("uru")).toEqual([{ name: "Uruguay", code: "UY", stations: 80 }]);
    expect(await api.countries("de")).toEqual([{ name: "Germany", code: "DE", stations: 6754 }]);
    expect((await api.tags("jazz")).map((t) => t.name)).toEqual(["jazz", "smooth jazz"]);
  });

  it("lists states from one cached list, of the country picked, filtered by what is typed", async () => {
    const fetch = fakeFetch(() =>
      json([
        { name: "California", countrycode: "US", stationcount: 900 },
        { name: "Texas", countrycode: "US", stationcount: 600 },
        { name: "Texas", countrycode: "MX", stationcount: 2 },
        { name: "Bayern", countrycode: "DE", stationcount: 700 }
      ])
    );
    const api = createRadioBrowser({ fetch });
    expect(await api.states("tex", "us")).toEqual([{ name: "Texas", countryCode: "US", stations: 600 }]);
    expect((await api.states("tex")).map((s) => s.countryCode)).toEqual(["US", "MX"]);
    expect((await api.states("", "DE")).map((s) => s.name)).toEqual(["Bayern"]);
    expect(fetch.mock.calls.filter(([u]) => String(u).includes("/json/states"))).toHaveLength(1);
  });

  it("searches within a state, and picks at random afresh each time instead of the most listened", async () => {
    const fetch = fakeFetch(() => json(search));
    const api = createRadioBrowser({ fetch });
    await api.search({ country: "US", state: "Texas", random: true }, 1);
    await api.search({ country: "US", state: "Texas", random: true }, 1);
    const calls = fetch.mock.calls.filter(([u]) => String(u).includes("/stations/search"));
    expect(calls).toHaveLength(2);
    const url = new URL(String(calls[0][0]));
    expect(url.searchParams.get("state")).toBe("Texas");
    expect(url.searchParams.get("order")).toBe("random");
    expect(url.searchParams.has("reverse")).toBe(false);
  });
});
