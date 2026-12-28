import { readdirSync } from "fs";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BotLocale, i18n, runWithLocale } from "../../utils/i18n";
import { premiumUpsell, trialOverNotice } from "../../utils/upsell";

afterEach(() => vi.unstubAllEnvs());

describe("premium upsell", () => {
  const reply = premiumUpsell("stay_24_7");
  const json = JSON.stringify(reply.embeds.map((e) => e.toJSON()));

  it("names the feature, the price and the scarcity", () => {
    expect(json).toContain("24/7 Mode");
    expect(json).toContain("$3");
    expect(json).toContain("50");
  });

  it("tells the user how to get it and how to link Discord", () => {
    expect(json).toContain("/premium link");
    expect(json).toMatch(/link your Discord/i);
  });

  it("offers a button straight to the campaign", () => {
    const row = reply.components[0].toJSON() as { components: Array<{ url?: string; label?: string }> };
    expect(row.components[0].url).toBe("https://www.patreon.com/c/u36360623");
  });

  it("works for every gated feature, named as the code backs it", () => {
    const playlists = JSON.stringify(premiumUpsell("more_playlists").embeds.map((e) => e.toJSON()));
    expect(playlists).toContain("More Saved Playlists");
    expect(playlists).not.toMatch(/unlimited/i);
    expect(JSON.stringify(premiumUpsell("priority_queue").embeds.map((e) => e.toJSON()))).toContain("Priority Queue");
  });
});

describe("the notice when the free first day of 24/7 ends", () => {
  const buttons = (notice: ReturnType<typeof trialOverNotice>) => (notice.components[0].toJSON().components as Array<{ url: string }>).map((b) => b.url);

  it("says how much music the day had, and offers the vote and Founder", () => {
    vi.stubEnv("TOPGG_TOKEN", "x");
    const notice = trialOverNotice(9.8 * 3600);
    expect(notice.content).toMatch(/^🎶 I played 9 hours of music here\.\n🌙 24\/7 mode was turned off/);
    expect(buttons(notice)).toEqual([expect.stringContaining("top.gg"), "https://www.patreon.com/c/u36360623"]);
  });

  it("offers no vote before votes count", () => {
    vi.stubEnv("TOPGG_TOKEN", "");
    expect(buttons(trialOverNotice(0))).toEqual(["https://www.patreon.com/c/u36360623"]);
  });

  it.each([0, 1.9 * 3600])("leaves the hours out when there is little to tell (%d s)", (played) => {
    expect(trialOverNotice(played).content).toMatch(/^🌙 [^\n]+$/);
  });

  it("tells the hours in every language", () => {
    const locales = readdirSync(path.join(__dirname, "../../locales")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5) as BotLocale);
    expect(locales.length).toBeGreaterThan(20);
    for (const locale of locales) {
      const [hours] = runWithLocale(locale, () => trialOverNotice(12 * 3600)).content.split("\n");
      expect(hours, locale).toContain("12");
      expect(hours, locale).not.toMatch(/[{}]|trialPlayed/);
      if (locale !== "en") expect(hours, locale).not.toContain(i18n.__mf("stay247.trialPlayed", { hours: 12 }));
    }
  });
});
