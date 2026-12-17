import { describe, expect, it } from "vitest";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS } from "../../../../shared/links";
import { bots, columns } from "../../data/comparison";
import { faqs } from "../../data/faq";
import { PRICING_TIERS } from "../../data/pricing";
import { DO_NOT_CLAIM, knowledgeText, searchCommands } from "./knowledge";

describe("knowledgeText", () => {
  it("states the real audio and AI DJ facts and none of the false ones", () => {
    const k = knowledgeText();
    expect(k).toContain("128 kbps");
    expect(k).toContain("256 kbps");
    expect(k).toContain("3 uses a day per server free, 50 a day with premium");
    // 320 kbps is never a Bypass fact; it may appear only where a competitor's own page states it.
    const lines320 = k.split("\n").filter((line) => /320/.test(line));
    for (const line of lines320) expect(line, line).toMatch(/^Green-bot — .*\(source: /);
    expect(k).not.toMatch(/enterprise|\bpro\b tier/i);
    expect(k).not.toMatch(/unlimited playlists|exclusive commands|early access/i);
    for (const f of faqs) expect(k).toContain(f.question);
    expect(k).toContain(`$${FOUNDER_PRICE_USD}`);
    expect(k).toContain(String(FOUNDER_SPOTS));
  });

  it("carries every FAQ answer and the fixed lines", () => {
    const k = knowledgeText();
    for (const f of faqs) expect(k).toContain(f.answer);
    expect(k).toContain("Studio: future tiers, waitlist only; nothing to buy yet.");
    expect(k).toContain(
      "Audio quality: free servers stream at 128 kbps; premium, a recent vote or a support-server boost raise it to up to 256 kbps."
    );
    expect(k).toContain("AI DJ (/ai): 3 uses a day per server free, 50 a day with premium.");
    expect(k).toContain(
      "Premium can also be unlocked by boosting the Bypass support server; a vote for Bypass gives 24/7 and up to 256 kbps for 12 hours."
    );
  });

  it("states the queue limits and the Founder queue perks the bot enforces", () => {
    const k = knowledgeText();
    expect(k).toContain(
      "Queue: up to 500 songs per server by default (admins can set 1-1,000 with /settings queue); Founders can fill it to 1,000 songs on servers whose limit is 500 or more."
    );
    expect(k).toContain("Up to 10 of a Founder's songs at a time play before other listeners' waiting songs (priority queue); the rest of a long playlist goes in at the end.");
    expect(k).toContain("Saved playlists: 50 per person or server free, up to 500 for Founders, 1,000 songs each.");
  });

  it("says audio filters are free and never sells them as a Founder perk", () => {
    expect(knowledgeText()).toContain("Audio filters (/effects) are free for everyone.");
    const founder = PRICING_TIERS.find((t) => t.name === "Founder")!;
    for (const f of founder.features) expect(f).not.toMatch(/filter/i);
  });

  it("lists Free and Founder features but not the Studio ones or its price", () => {
    const k = knowledgeText();
    const tier = (name: string) => PRICING_TIERS.find((t) => t.name === name)!;
    for (const f of tier("Free").features) expect(k).toContain(f);
    for (const f of tier("Founder").features) expect(k).toContain(f);
    for (const f of tier("Studio").features) expect(k).not.toContain(f);
    expect(k).not.toContain(tier("Studio").price);
  });

  it("puts the sections in order: FAQ, plans, fixed facts, comparison", () => {
    const k = knowledgeText();
    const at = (s: string) => k.indexOf(s);
    expect(at(faqs[0].question)).toBeGreaterThanOrEqual(0);
    expect(at(faqs[faqs.length - 1].answer)).toBeLessThan(at("Studio: future tiers"));
    expect(at("Studio: future tiers")).toBeLessThan(at("Audio quality: free servers"));
    expect(at("Premium can also be unlocked")).toBeLessThan(at("Jockie Music — "));
  });

  it("quotes every sourced competitor cell and no unsourced one", () => {
    const k = knowledgeText();
    for (const bot of bots.filter((b) => !b.isBypass)) {
      for (const col of columns) {
        const cell = bot.cells[col.key];
        const line = `${bot.name} — ${col.label}: ${cell.value} (source: ${cell.source?.label})`;
        if (cell.source && cell.value !== null) expect(k).toContain(line);
        else expect(k).not.toContain(`${bot.name} — ${col.label}:`);
      }
    }
  });

  it("states Bypass's own comparison cells, which need no source (ruling R6)", () => {
    const k = knowledgeText();
    const bypass = bots.find((b) => b.isBypass)!;
    expect(bypass).toBeDefined();
    let stated = 0;
    for (const col of columns) {
      const cell = bypass.cells[col.key];
      if (cell.value === null) {
        expect(k).not.toContain(`${bypass.name} — ${col.label}:`);
        continue;
      }
      expect(k.split("\n")).toContain(`${bypass.name} — ${col.label}: ${cell.value}`);
      stated++;
    }
    expect(stated).toBeGreaterThan(0);
    expect(k).toContain(`Bypass — Audio quality, as stated: ${bypass.cells.audio.value}`);
    // Bypass's lines come before the competitors', under their own heading.
    expect(k.indexOf("Bypass — ")).toBeLessThan(k.indexOf("Jockie Music — "));
  });

  it("is stable", () => {
    expect(knowledgeText()).toBe(knowledgeText());
  });

  it("exports the do-not-claim list", () => {
    expect(DO_NOT_CLAIM).toEqual([
      "unlimited playlists",
      "per-user /user settings",
      "320 kbps audio",
      "exclusive commands",
      "early access to new features",
    ]);
  });
});

describe("searchCommands", () => {
  it("finds commands by name first", () => {
    expect(searchCommands("skip")[0].name).toBe("/skip");
    expect(searchCommands("lyrics").map((h) => h.name)).toContain("/lyrics");
    expect(searchCommands("a").length).toBeLessThanOrEqual(8);
    expect(searchCommands("   ")).toEqual([]);
  });

  it("matches an exact name with or without the slash, and subcommands", () => {
    expect(searchCommands("/skip")[0].name).toBe("/skip");
    expect(searchCommands("ai radio")[0].name).toBe("/ai radio");
    expect(searchCommands("SKIP")[0].name).toBe("/skip");
  });

  it("returns usage, description, premium flag and the manual page", () => {
    const [play] = searchCommands("play");
    expect(play).toMatchObject({ name: "/play", premium: false, page: "/commands/play" });
    expect(play.usage).toContain("/play");
    expect(play.description.length).toBeGreaterThan(0);
    expect(searchCommands("247")[0]).toMatchObject({ name: "/247", premium: true, page: "/commands/247" });
    expect(searchCommands("effects bassboost")[0]).toMatchObject({ name: "/effects bassboost", page: "/commands/effects" });
    const noPage = searchCommands("ping")[0];
    expect(noPage.name).toBe("/ping");
    expect(noPage.page).toBeUndefined();
  });

  it("falls back to usage and description matches, and honours the limit", () => {
    expect(searchCommands("vocals").map((h) => h.name)).toContain("/effects karaoke");
    expect(searchCommands("effects", 3)).toHaveLength(3);
    expect(searchCommands("zzzzqqq")).toEqual([]);
  });
});
