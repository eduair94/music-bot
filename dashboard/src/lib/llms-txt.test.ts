import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS, SITE_URL } from "../../../shared/links";
import { INVITE_PERMISSION_LIST } from "../../../shared/invitePermissions";
import { commandDocs } from "../data/commandDocs";
import { commands, COMMAND_COUNT } from "../data/commands";
import { faqs } from "../data/faq";
import { PRICING_TIERS } from "../data/pricing";
import { DO_NOT_CLAIM } from "./assistant/knowledge";
import { BOT_LANGUAGES, llmsFullText, llmsText } from "./llms-txt";
import { LANGUAGE_COUNT } from "./site";

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g;
const linksOf = (text: string) => [...text.matchAll(LINK)].map((m) => m[1]);
/** External hosts the files may link to; everything else must be the site itself. */
const EXTERNAL = [/^https:\/\/discord\.gg\//, /^https:\/\/github\.com\//, /^https:\/\/www\.patreon\.com\//, /^https:\/\/top\.gg\//];
const internalOrKnown = (href: string) => href.startsWith(`${SITE_URL}/`) || href === SITE_URL || EXTERNAL.some((re) => re.test(href));

describe("llms.txt", () => {
  const text = llmsText();

  it("follows the llmstxt.org layout: H1, blockquote summary, H2 sections", () => {
    expect(text.startsWith("# Bypass\n\n> ")).toBe(true);
    expect(text).toMatch(/^## Links$/m);
    expect(text).toMatch(/^## Command guides$/m);
  });

  it("links the full file and every command guide page", () => {
    expect(text).toContain(`(${SITE_URL}/llms-full.txt)`);
    for (const doc of commandDocs) expect(text).toContain(`[${doc.command}](${SITE_URL}/commands/${doc.slug})`);
  });

  it("links only the public site and the known external pages", () => {
    for (const href of linksOf(text)) expect(internalOrKnown(href), href).toBe(true);
  });

  it("states the Founder price, the spots and the real AI DJ allowance", () => {
    expect(text).toContain(`USD ${FOUNDER_PRICE_USD}/month`);
    expect(text).toContain(`${FOUNDER_SPOTS} spots`);
    expect(text).toContain("3 requests a day per server free, 50 a day with premium");
  });
});

describe("llms-full.txt", () => {
  const text = llmsFullText();

  it("stays small enough for one assistant fetch", () => {
    expect(new TextEncoder().encode(text).length).toBeLessThan(150 * 1024);
  });

  it("lists every command of the catalogue with its usage", () => {
    expect(text).toContain(`## Every command (${COMMAND_COUNT})`);
    for (const c of commands) expect(text, c.name).toContain(`\`${c.usage}\`: ${c.description}`);
  });

  it("carries every command manual, every FAQ answer and every invite permission", () => {
    for (const doc of commandDocs) {
      expect(text).toContain(`### ${doc.command}\n\nGuide: ${SITE_URL}/commands/${doc.slug}`);
      for (const p of doc.intro) expect(text).toContain(p);
    }
    for (const f of faqs) expect(text).toContain(`### ${f.question}\n\n${f.answer}`);
    for (const p of INVITE_PERMISSION_LIST) expect(text).toContain(`${p.name}: ${p.why}`);
  });

  it("prices the plans as the pricing cards do, Studio without a price", () => {
    const free = PRICING_TIERS.find((t) => t.id === "free")!;
    const founder = PRICING_TIERS.find((t) => t.id === "founder")!;
    const studio = PRICING_TIERS.find((t) => t.id === "studio")!;
    expect(text).toContain(`### Free: ${free.price}`);
    expect(text).toContain(`### Founder: ${founder.price}${founder.period} on Patreon`);
    for (const f of [...free.features, ...founder.features]) expect(text).toContain(f);
    expect(text).not.toContain(studio.price);
  });

  it("names the false claims only in the section that says they are not features", () => {
    const [before, after] = text.split("## What Bypass does not offer");
    const section = after.split("\n## ")[0];
    for (const claim of DO_NOT_CLAIM) {
      expect(section).toContain(claim);
      expect(before.toLowerCase()).not.toContain(claim.toLowerCase());
    }
    expect(text.replace(section, "")).not.toMatch(/320/);
  });

  it("links only the public site and the known external pages", () => {
    for (const href of linksOf(text)) expect(internalOrKnown(href), href).toBe(true);
    expect(text).not.toMatch(/localhost|127\.0\.0\.1/);
  });
});

describe("BOT_LANGUAGES", () => {
  it("names one language per locale file the bot ships", () => {
    const files = readdirSync(join(__dirname, "../../../locales"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""))
      .sort();
    expect(Object.keys(BOT_LANGUAGES).sort()).toEqual(files);
    expect(files).toHaveLength(LANGUAGE_COUNT);
  });
});
