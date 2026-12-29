import { describe, expect, it } from "vitest";
import { classifyUrl, paramsFromDataset } from "./clicks";
import { stripLocale, CONSENT_COUNTRIES, countryRequiresConsent, isExcludedPath, pageGroup, timeZoneRequiresConsent } from "./config";
import { analyticsUserHash } from "./identity";
import { clarityScript, DROP_OAUTH_CODE_SCRIPT, ENGAGE_FALLBACK_MS, gtagInitScript, whenEngaged } from "./scripts";

const ORIGIN = "https://bypassmusicbot.com";
const at = (href: string) => classifyUrl(new URL(href, `${ORIGIN}/`), ORIGIN);

describe("classifyUrl", () => {
  it("tracks site invite links with their ref", () => {
    expect(at("/invite?ref=site-hero")).toEqual({ event: "add_bot_click", params: { ref: "site-hero" } });
    expect(at("/invite")).toEqual({ event: "add_bot_click", params: { ref: undefined } });
  });

  it("tracks Discord bot authorize links but not login-style OAuth", () => {
    expect(at("https://discord.com/api/oauth2/authorize?client_id=1&scope=bot+applications.commands")?.event).toBe("add_bot_click");
    expect(at("https://discord.com/oauth2/authorize?client_id=1&scope=bot%20applications.commands")?.event).toBe("add_bot_click");
    expect(at("https://discord.com/oauth2/authorize?client_id=1")?.event).toBe("add_bot_click");
    expect(at("https://discord.com/oauth2/authorize?client_id=1&scope=identify")).toBeNull();
  });

  it("maps support, premium, vote, github and login links", () => {
    expect(at("/support")?.event).toBe("support_click");
    expect(at("https://discord.gg/KwKwtasGZE")?.event).toBe("support_click");
    expect(at("https://discord.com/invite/KwKwtasGZE")?.event).toBe("support_click");
    expect(at("https://www.patreon.com/c/u36360623")?.event).toBe("premium_click");
    expect(at("https://top.gg/bot/1/vote")).toEqual({ event: "vote_click", params: { site: "topgg" } });
    expect(at("https://discordbotlist.com/bots/bypass")).toEqual({ event: "vote_click", params: { site: "discordbotlist" } });
    expect(at("https://github.com/eduair94/music-bot")?.event).toBe("github_click");
    expect(at("/login")?.event).toBe("login_start");
    expect(at("https://www.trustpilot.com/evaluate/bypassmusicbot.com")).toEqual({ event: "vote_click", params: { site: "trustpilot" } });
    expect(at("https://www.trustpilot.com/review/bypassmusicbot.com")).toBeNull();
  });

  it("counts walks to other pages of the site, without the language prefix or query", () => {
    expect(at("/commands")).toEqual({ event: "nav_click", params: { to: "/commands" } });
    expect(at("/es/compare?x=1")).toEqual({ event: "nav_click", params: { to: "/compare" } });
    expect(at("/es#pricing")).toEqual({ event: "nav_click", params: { to: "/#pricing" } });
    expect(at("/es/invite?ref=site-hero")).toEqual({ event: "add_bot_click", params: { ref: "site-hero" } });
    expect(at("/api/public/stats")).toBeNull();
    expect(at("/llms.txt")).toBeNull();
  });

  it("does not count dashboard tabs as page walks", () => {
    const fromDashboard = (href: string) => classifyUrl(new URL(href, `${ORIGIN}/`), ORIGIN, "/es/servers/1");
    expect(fromDashboard("/servers/1/player")).toBeNull();
    expect(fromDashboard("/invite?ref=dash")?.event).toBe("add_bot_click");
  });

  it("ignores everything else", () => {
    expect(at("https://example.com/invite")).toBeNull();
    expect(at("mailto:someone@example.com")).toBeNull();
  });
});

describe("stripLocale", () => {
  it("drops a leading locale segment only", () => {
    expect(stripLocale("/es/commands")).toBe("/commands");
    expect(stripLocale("/pt-BR")).toBe("/");
    expect(stripLocale("/commands")).toBe("/commands");
    expect(stripLocale("/espanol")).toBe("/espanol");
  });
});

describe("paramsFromDataset", () => {
  it("turns data-track-* into snake_case params and skips the event and location", () => {
    expect(paramsFromDataset({ track: "command_copy", trackLocation: "hero", trackCommand: "/play", trackSomeThing: "x" })).toEqual({
      command: "/play",
      some_thing: "x",
    });
  });
});

describe("page groups and exclusions", () => {
  it("groups paths", () => {
    expect(pageGroup("/")).toBe("landing");
    expect(pageGroup("/commands")).toBe("landing");
    expect(pageGroup("/login")).toBe("auth");
    expect(pageGroup("/servers/123/player")).toBe("dashboard");
    expect(pageGroup("/profile")).toBe("dashboard");
    expect(pageGroup("/serverside")).toBe("landing");
    expect(pageGroup("/es/servers/123")).toBe("dashboard");
    expect(pageGroup("/fr/login")).toBe("auth");
  });

  it("excludes the owner pages only", () => {
    expect(isExcludedPath("/admin")).toBe(true);
    expect(isExcludedPath("/insights/login")).toBe(true);
    expect(isExcludedPath("/administration")).toBe(false);
    expect(isExcludedPath("/servers")).toBe(false);
  });
});

describe("consent regions", () => {
  it("covers the EEA, UK and Switzerland", () => {
    expect(CONSENT_COUNTRIES).toHaveLength(32);
    for (const c of ["DE", "FR", "IE", "GR", "NO", "IS", "LI", "GB", "CH", "de"]) expect(countryRequiresConsent(c)).toBe(true);
    for (const c of ["US", "UY", "BR", "TR", "RU"]) expect(countryRequiresConsent(c)).toBe(false);
  });

  it("falls back to European time zones", () => {
    expect(timeZoneRequiresConsent("Europe/Madrid")).toBe(true);
    expect(timeZoneRequiresConsent("Atlantic/Canary")).toBe(true);
    expect(timeZoneRequiresConsent("Atlantic/Reykjavik")).toBe(true);
    expect(timeZoneRequiresConsent("America/Montevideo")).toBe(false);
    expect(timeZoneRequiresConsent("Atlantic/Bermuda")).toBe(false);
    expect(timeZoneRequiresConsent(undefined)).toBe(false);
  });
});

describe("analyticsUserHash", () => {
  it("is a stable 16-hex hash that never contains the id", () => {
    const hash = analyticsUserHash("123456789012345678");
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(analyticsUserHash("123456789012345678")).toBe(hash);
    expect(analyticsUserHash("223456789012345678")).not.toBe(hash);
    expect(analyticsUserHash(null)).toBeNull();
  });
});

describe("bootstrap scripts", () => {
  it("sets consent defaults before config and parses as JavaScript", () => {
    const script = gtagInitScript("G-TEST000000", "landing");
    expect(() => new Function(script)).not.toThrow();
    const defaults = script.indexOf("'consent','default'");
    expect(defaults).toBeGreaterThan(-1);
    expect(defaults).toBeLessThan(script.indexOf("'config'"));
    expect(script.indexOf("'consent','update'")).toBeLessThan(script.indexOf("'config'"));
    expect(script).toContain('"GB","CH"');
    expect(script).toContain("wait_for_update:500");
    // A cached "must ask" from our own geo lookup makes the global default denied as well.
    expect(script).toContain("analytics_storage:g&&g.r===true?'denied':'granted'");
    expect(script.indexOf('"bp_geo"')).toBeLessThan(script.indexOf("g&&g.r===true"));
    expect(script).toContain("traffic_type='internal'");
    // gtag.js is injected after config, not preloaded by next/script.
    expect(script.indexOf("googletagmanager.com/gtag/js?id=G-TEST000000")).toBeGreaterThan(script.indexOf("'config'"));
  });

  it("sends Clarity a denied signal only while an asked visitor has no choice", () => {
    const asked = clarityScript("testclarity", "landing", true);
    const notAsked = clarityScript("testclarity", "dashboard", false);
    expect(() => new Function(asked)).not.toThrow();
    expect(asked).toContain("&&true)k='denied'");
    expect(notAsked).toContain("&&false)k='denied'");
    expect(notAsked).toContain('"dashboard"');
    expect(asked).toContain('https://www.clarity.ms/tag/');
    // The queue is defined before the tag is deferred, so consent calls are never lost.
    expect(asked.indexOf("c[a]=c[a]||function")).toBeLessThan(asked.indexOf("addEventListener"));
  });

  it("starts the third-party tags only on interaction or after the fallback delay", () => {
    const gtag = gtagInitScript("G-TEST000000", "landing");
    const clarity = clarityScript("testclarity", "landing", false);
    for (const script of [gtag, clarity]) {
      expect(script).toContain("'pointerdown'");
      expect(script).toContain(`setTimeout(go,${ENGAGE_FALLBACK_MS})`);
      expect(script).not.toContain("addEventListener('load',L");
    }
  });

  it("runs the engaged callback exactly once", () => {
    const listeners = new Map<string, () => void>();
    const timers: Array<() => void> = [];
    const win = {
      addEventListener: (e: string, f: () => void) => listeners.set(e, f),
      removeEventListener: (e: string) => listeners.delete(e),
    };
    let calls = 0;
    new Function("window", "document", "setTimeout", "cb", `function F(){cb()}${whenEngaged("F")}`)(
      win,
      { readyState: "complete" },
      (f: () => void) => timers.push(f),
      () => calls++,
    );
    expect(calls).toBe(0);
    listeners.get("scroll")?.();
    expect(calls).toBe(1);
    expect(listeners.size).toBe(0);
    timers.forEach((f) => f());
    expect(calls).toBe(1);
  });
});

describe("visits from automated browsers", () => {
  const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

  /** Runs a bootstrap script as a page would, with these navigator values; returns what it handed GA and Clarity. */
  function run(script: string, navigator: { userAgent: string; webdriver?: boolean }, stored: Record<string, string> = {}) {
    const window: Record<string, unknown> = { addEventListener() {}, removeEventListener() {} };
    const clarity: unknown[][] = [];
    window.clarity = (...args: unknown[]) => clarity.push(args);
    const localStorage = { getItem: (key: string) => stored[key] ?? null };
    new Function("window", "navigator", "localStorage", "document", "setTimeout", script)(
      window,
      navigator,
      localStorage,
      { readyState: "loading", getElementsByTagName: () => [] },
      () => 0
    );
    const config = ((window.dataLayer as IArguments[] | undefined) ?? []).map((a) => [...a]).find((a) => a[0] === "config");
    return { gaParams: config?.[2] as Record<string, unknown> | undefined, clarity };
  }

  it.each([
    ["Lighthouse and PageSpeed Insights", { userAgent: `${CHROME} Chrome-Lighthouse` }],
    ["a headless Chrome", { userAgent: CHROME.replace("Chrome/", "HeadlessChrome/") }],
    ["a browser driven by automation (Playwright, Puppeteer, WebDriver)", { userAgent: CHROME, webdriver: true }]
  ])("count %s as internal traffic", (_name, navigator) => {
    expect(run(gtagInitScript("G-TEST000000", "landing"), navigator).gaParams?.traffic_type).toBe("internal");
    expect(run(clarityScript("testclarity", "landing", false), navigator).clarity).toContainEqual(["set", "internal", "1"]);
  });

  it("leave a person's browser alone", () => {
    expect(run(gtagInitScript("G-TEST000000", "landing"), { userAgent: CHROME, webdriver: false }).gaParams).not.toHaveProperty("traffic_type");
    expect(run(clarityScript("testclarity", "landing", false), { userAgent: CHROME }).clarity).not.toContainEqual(["set", "internal", "1"]);
  });

  it("still count the owner's marked browsers as internal", () => {
    const owner = { bp_internal: "1" };
    expect(run(gtagInitScript("G-TEST000000", "landing"), { userAgent: CHROME }, owner).gaParams?.traffic_type).toBe("internal");
  });
});

describe("the address after adding the bot", () => {
  function addressAfter(href: string): string {
    const location = new URL(href);
    const history = {
      state: { kept: true },
      replaceState(state: unknown, _title: string, to: string) {
        expect(state).toBe(history.state);
        location.href = new URL(to, location).href;
      },
    };
    new Function("location", "history", DROP_OAUTH_CODE_SCRIPT)(location, history);
    return location.pathname + location.search + location.hash;
  }

  it("loses Discord's OAuth code and keeps the rest", () => {
    expect(addressAfter("https://x.test/ja/invite/added?code=s3cret&state=site-hero&guild_id=1&permissions=8#a")).toBe(
      "/ja/invite/added?state=site-hero&guild_id=1&permissions=8#a"
    );
    expect(addressAfter("https://x.test/invite/added?code=a&code=b")).toBe("/invite/added");
  });

  it("is left alone without one", () => {
    expect(addressAfter("https://x.test/invite/added?state=a%20b&guild_id=1")).toBe("/invite/added?state=a%20b&guild_id=1");
  });
});
