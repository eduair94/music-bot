import { describe, expect, it } from "vitest";
import {
  addedGuildId,
  buildInviteClick,
  buildRedirectClick,
  countryFrom,
  gaSessionCookie,
  inviteHeaders,
  isNonHumanRequest,
  isPersonsClick,
  requestedInstance,
  utcDayKey,
} from "./invite-click";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const NOW = Date.parse("2026-11-27T12:00:00Z");

function req(over: Partial<Parameters<typeof buildInviteClick>[0]> = {}) {
  return { searchParams: {}, cookies: {}, headers: { "user-agent": CHROME }, ...over };
}

describe("buildInviteClick", () => {
  it("prefers an external ?ref, normalized", () => {
    const c = buildInviteClick(req({ searchParams: { ref: "TopGG", utm_source: "reddit" } }), "id1", NOW);
    expect(c).toMatchObject({ id: "id1", ts: NOW, ref: "topgg", utmSource: "reddit", instance: 1 });
    expect(c.placement).toBeUndefined();
  });

  it("treats website button refs as placement, keeping the channel", () => {
    const ft = encodeURIComponent(JSON.stringify({ s: "topgg", m: "referral", t: NOW - 1000 }));
    const fromList = buildInviteClick(req({ searchParams: { ref: "Site_Hero" }, cookies: { bp_ft: ft } }), "p1", NOW);
    expect(fromList).toMatchObject({ ref: "topgg", placement: "site-hero" });
    const viaUtm = buildInviteClick(req({ searchParams: { ref: "site-pricing", utm_source: "reddit" } }), "p2", NOW);
    expect(viaUtm).toMatchObject({ ref: "reddit", placement: "site-pricing" });
    const plain = buildInviteClick(req({ searchParams: { ref: "site-hero" } }), "p3", NOW);
    expect(plain).toMatchObject({ ref: "site-hero", placement: "site-hero" });
  });

  it("credits an AI assistant's utm_source=<host> to its channel", () => {
    // ChatGPT tags every cited link ?utm_source=chatgpt.com (12-21: 5 joins came that way as "chatgpt-com").
    const c = buildInviteClick(req({ searchParams: { ref: "site-hero", utm_source: "chatgpt.com" } }), "ai", NOW);
    expect(c).toMatchObject({ ref: "chatgpt", placement: "site-hero", utmSource: "chatgpt-com" });
  });

  it("falls back to utm_source, then first touch, then site", () => {
    expect(buildInviteClick(req({ searchParams: { utm_source: "Reddit" } }), "a", NOW).ref).toBe("reddit");
    const ft = encodeURIComponent(JSON.stringify({ s: "top-gg", m: "referral", c: "launch", t: NOW - 1000 }));
    const fromTouch = buildInviteClick(req({ cookies: { bp_ft: ft } }), "b", NOW);
    expect(fromTouch).toMatchObject({ ref: "top-gg", utmMedium: "referral", utmCampaign: "launch" });
    expect(buildInviteClick(req(), "c", NOW).ref).toBe("site");
  });

  it("treats a direct first touch as no information", () => {
    const ft = encodeURIComponent(JSON.stringify({ s: "direct", m: "none", t: NOW }));
    expect(buildInviteClick(req({ cookies: { bp_ft: ft } }), "d", NOW).ref).toBe("site");
  });

  it("reads GA client and session ids and the country", () => {
    const c = buildInviteClick(
      req({
        cookies: { _ga: "GA1.1.123456789.1700000000", _ga_ABC123: "GS2.1.s1764240000$o3$g1$t1764240100$j0$l0$h0" },
        headers: { "user-agent": CHROME, "cf-ipcountry": "uy" },
        gaMeasurementId: "G-ABC123",
      }),
      "e",
      NOW
    );
    expect(c).toMatchObject({ gaClientId: "123456789.1700000000", gaSessionId: "1764240000", country: "UY" });
  });

  it("omits unknown fields entirely", () => {
    const c = buildInviteClick(req(), "f", NOW);
    // siteJs / router are always recorded: false is an answer, a missing field means an older record.
    expect(Object.keys(c).sort()).toEqual(["id", "instance", "ref", "router", "siteJs", "ts"]);
  });

  // 2026-12-13: ~25 website-button clicks a day from countries GA4 and Clarity
  // never see, 0 joins among them. Whether the browser ran the site, and
  // whether the press came from a loaded page, are kept to tell them apart.
  it("records whether the browser had run the site and whether a loaded page sent the press", () => {
    const ft = encodeURIComponent(JSON.stringify({ s: "direct", m: "none", t: NOW - 1000 }));
    const visitor = buildInviteClick(
      req({ searchParams: { ref: "site-hero" }, cookies: { bp_ft: ft }, headers: { "user-agent": CHROME, rsc: "1" } }),
      "v",
      NOW
    );
    expect(visitor).toMatchObject({ ref: "site-hero", placement: "site-hero", siteJs: true, router: true });

    const fetched = buildInviteClick(req({ searchParams: { ref: "site-hero" } }), "p", NOW);
    expect(fetched).toMatchObject({ siteJs: false, router: false });
  });
});

describe("helpers", () => {
  it("finds the GA session cookie for the property, else any _ga_*", () => {
    expect(gaSessionCookie({ _ga_X1: "a", _ga_Y2: "b" }, "G-Y2")).toBe("b");
    expect(gaSessionCookie({ _ga_X1: "a" }, "G-Y2")).toBe("a");
    expect(gaSessionCookie({ _ga: "x" })).toBeUndefined();
  });

  it("accepts ?bot=2..4 only", () => {
    expect(requestedInstance({ bot: "3" })).toBe(3);
    expect(requestedInstance({ bot: "1" })).toBe(1);
    expect(requestedInstance({ bot: "7" })).toBe(1);
    expect(requestedInstance({ bot: "nope" })).toBe(1);
    expect(requestedInstance({})).toBe(1);
  });

  it("filters link unfurlers, crawlers and prefetches", () => {
    expect(isNonHumanRequest({ "user-agent": CHROME })).toBe(false);
    expect(isNonHumanRequest({ "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" })).toBe(true);
    expect(isNonHumanRequest({ "user-agent": "Mozilla/5.0 (Linux; Android 9; CUBOT X19) Chrome/120 Mobile" })).toBe(false);
    expect(isNonHumanRequest({ "user-agent": CHROME, "next-router-prefetch": "1" })).toBe(true);
    expect(isNonHumanRequest({ "user-agent": CHROME, "sec-purpose": "prefetch;prerender" })).toBe(true);
    expect(isNonHumanRequest({})).toBe(true);
  });

  it("country and day keys", () => {
    expect(countryFrom("XX")).toBeUndefined();
    expect(countryFrom("T1")).toBeUndefined();
    expect(countryFrom("de")).toBe("DE");
    expect(utcDayKey(Date.parse("2026-11-27T23:59:59Z"))).toBe("2026-11-27");
  });
});

describe("a website button counts when it was pressed on the site", () => {
  const from = (site?: string) => ({ "user-agent": CHROME, ...(site === undefined ? {} : { "sec-fetch-site": site }) });

  it("counts a button pressed on a page of the site", () => {
    expect(isPersonsClick({ ref: "site-hero" }, from("same-origin"))).toBe(true);
    expect(isPersonsClick({ ref: "site-footer" }, from("same-site"))).toBe(true);
    expect(isPersonsClick({ ref: "site-pricing" }, from(" Same-Origin "))).toBe(true);
  });

  it("does not count a button's link that a program collected and fetched", () => {
    // A browser driven to the address says "none", a link on another site
    // "cross-site", an HTTP client with a browser's name says nothing.
    expect(isPersonsClick({ ref: "site-hero" }, from("none"))).toBe(false);
    expect(isPersonsClick({ ref: "site-hero" }, from("cross-site"))).toBe(false);
    expect(isPersonsClick({ ref: "site-hero" }, from())).toBe(false);
    expect(isPersonsClick({ ref: "site-hero" }, from(""))).toBe(false);
  });

  it("reads the button's code as the click does", () => {
    expect(isPersonsClick({ ref: "Site_Hero" }, from("none"))).toBe(false);
    expect(isPersonsClick({ ref: ["site-header", "topgg"] }, from("none"))).toBe(false);
    expect(isPersonsClick({ ref: "Site_Hero" }, from("same-origin"))).toBe(true);
  });

  it("takes links that live outside the site from wherever a browser comes", () => {
    // Listings link from their own pages, a referral link is pasted in
    // Discord and opens the browser, the bare link is typed.
    expect(isPersonsClick({ ref: "topgg" }, from("cross-site"))).toBe(true);
    expect(isPersonsClick({ ref: "u-123456789012345678" }, from("none"))).toBe(true);
    expect(isPersonsClick({}, from("none"))).toBe(true);
    expect(isPersonsClick({ utm_source: "reddit" }, from("cross-site"))).toBe(true);
    expect(isPersonsClick({}, from("same-origin"))).toBe(true);
  });

  // The programs that fetched every button also fetched the bare link and
  // the listings' links. A browser always says how a navigation started.
  it("does not count any link fetched by something that only has a browser's name", () => {
    expect(isPersonsClick({}, from())).toBe(false);
    expect(isPersonsClick({ ref: "topgg" }, from())).toBe(false);
    expect(isPersonsClick({ utm_source: "reddit" }, from(""))).toBe(false);
    expect(isPersonsClick({ ref: "u-123456789012345678" }, from("  "))).toBe(false);
  });

  it("still turns unfurlers, crawlers and prefetches away, whatever the link", () => {
    const bot = "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";
    expect(isPersonsClick({ ref: "site-hero" }, { "user-agent": bot, "sec-fetch-site": "same-origin" })).toBe(false);
    expect(isPersonsClick({ ref: "topgg" }, { "user-agent": bot })).toBe(false);
    expect(isPersonsClick({ ref: "site-hero" }, { ...from("same-origin"), "next-router-prefetch": "1" })).toBe(false);
  });
});

describe("inviteHeaders", () => {
  const request = (sent: Record<string, string>) => inviteHeaders((name) => sent[name] ?? null);

  it("takes from the request what the click logging decides on", () => {
    const headers = request({ "user-agent": CHROME, "sec-fetch-site": "same-origin", "cf-ipcountry": "UY", cookie: "session=1" });

    expect(isPersonsClick({ ref: "site-hero" }, headers)).toBe(true);
    expect(countryFrom(headers["cf-ipcountry"])).toBe("UY");
    expect(headers).not.toHaveProperty("cookie");
  });

  it("keeps the header that marks a client-side navigation", () => {
    expect(request({ "user-agent": CHROME, rsc: "1" }).rsc).toBe("1");
  });

  it("carries what tells a fetched button link and a prefetch from a press", () => {
    expect(isPersonsClick({ ref: "site-hero" }, request({ "user-agent": CHROME, "sec-fetch-site": "none" }))).toBe(false);
    expect(isPersonsClick({ ref: "site-hero" }, request({ "user-agent": CHROME }))).toBe(false);
    const prefetches: Record<string, string>[] = [{ "next-router-prefetch": "1" }, { purpose: "prefetch" }, { "sec-purpose": "prefetch" }, { "x-purpose": "prefetch" }];
    for (const prefetch of prefetches) {
      const headers = request({ "user-agent": CHROME, "sec-fetch-site": "same-origin", ...prefetch });
      expect(isPersonsClick({ ref: "site-hero" }, headers), JSON.stringify(prefetch)).toBe(false);
    }
    expect(isPersonsClick({ ref: "topgg" }, request({}))).toBe(false);
  });
});

describe("addedGuildId", () => {
  it("reads the server Discord added the bot to, for the button that opens it", () => {
    expect(addedGuildId({ guild_id: "1066182746399055993", code: "abc" })).toBe("1066182746399055993");
    expect(addedGuildId({ guild_id: ["1066182746399055993", "2"] })).toBe("1066182746399055993");
  });

  it("is null for anything that is not a server id, so no link is built from it", () => {
    for (const guild_id of [undefined, "", "12", "@me", "1066182746399055993/../x", "javascript:alert(1)"]) {
      expect(addedGuildId({ guild_id })).toBeNull();
    }
  });
});

describe("buildRedirectClick", () => {
  const GUILD = "1066182746399055993";

  it("stores the listing ref and the guild Discord added the bot to", () => {
    const c = buildRedirectClick(req({ searchParams: { guild_id: GUILD, state: "DiscordListGG", code: "abc", permissions: "1" } }), "r1", NOW);
    expect(c).toMatchObject({ id: "r1", ts: NOW, ref: "discordlistgg", guildId: GUILD, instance: 1 });
    expect(JSON.stringify(c)).not.toContain("abc");
  });

  // Discord returns to the English address; a browser in another language
  // then loads /es/invite/added with the same query, from the page itself.
  it("does not count the page loading again in the visitor's language", () => {
    const searchParams = { guild_id: GUILD, state: "discordlistgg" };
    const landed = (site: string) => req({ searchParams, headers: { "user-agent": CHROME, "sec-fetch-site": site } });

    expect(buildRedirectClick(landed("cross-site"), "x", NOW)).toMatchObject({ ref: "discordlistgg", guildId: GUILD });
    expect(buildRedirectClick(landed("none"), "x", NOW)).toMatchObject({ guildId: GUILD });
    expect(buildRedirectClick(landed("same-origin"), "x", NOW)).toBeNull();
    expect(buildRedirectClick(landed("same-site"), "x", NOW)).toBeNull();
  });

  it("refuses a bad guild id, a non-listing state or a cancelled add", () => {
    expect(buildRedirectClick(req({ searchParams: { guild_id: "12", state: "discordlistgg" } }), "x", NOW)).toBeNull();
    expect(buildRedirectClick(req({ searchParams: { guild_id: GUILD, state: "u-123456789012345678" } }), "x", NOW)).toBeNull();
    expect(buildRedirectClick(req({ searchParams: { guild_id: GUILD, state: "site-hero" } }), "x", NOW)).toBeNull();
    expect(buildRedirectClick(req({ searchParams: { guild_id: GUILD } }), "x", NOW)).toBeNull();
    expect(buildRedirectClick(req({ searchParams: { guild_id: GUILD, state: "discordlistgg", error: "access_denied" } }), "x", NOW)).toBeNull();
  });
});
