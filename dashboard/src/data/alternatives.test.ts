import { describe, expect, it } from "vitest";
import { commandDocs } from "./commandDocs";
import copy from "../../messages/en/alternatives.json";
import { alternatives, faqFor, getAlternative, localizeAlternatives, needs } from "./alternatives";

describe("alternatives data", () => {
  it("has unique URL-safe slugs", () => {
    const slugs = alternatives.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9-]+$/);
    expect(getAlternative("rythm")?.name).toBe("Rythm");
    expect(getAlternative("nope")).toBeUndefined();
  });

  it("keeps titles and descriptions inside search-result limits", () => {
    for (const alt of alternatives) {
      // The layout template adds " · Bypass" (9 characters).
      expect(alt.title.length + 9, alt.slug).toBeLessThanOrEqual(60);
      expect(alt.description.length, alt.slug).toBeLessThanOrEqual(160);
      expect(alt.h1.length, alt.slug).toBeLessThanOrEqual(70);
    }
  });

  it("sources every claim about another bot with an https link", () => {
    for (const alt of alternatives) {
      expect(alt.facts.length, alt.slug).toBeGreaterThan(0);
      for (const fact of alt.facts) {
        expect(fact.source?.url, `${alt.slug}: ${fact.text}`).toMatch(/^https:\/\//);
        expect(fact.source?.label.length).toBeGreaterThan(0);
      }
    }
  });

  it("links only to command guides that exist", () => {
    const slugs = new Set(commandDocs.map((d) => d.slug));
    for (const row of needs) if (row.guide) expect(slugs.has(row.guide), row.guide).toBe(true);
  });

  it("never claims more than the bot backs up", () => {
    const text = JSON.stringify(alternatives) + JSON.stringify(needs);
    // PRODUCT.md "True claims only": no priority queue, no unlimited, no 320 kbps, no safety promises.
    for (const banned of [/priority queue/i, /unlimited/i, /320/, /never (be )?shut down/i, /safer/i]) {
      expect(text).not.toMatch(banned);
    }
  });

  it("reads every page string of the catalog, and no other key", () => {
    const used = new Set<string>();
    localizeAlternatives((key) => {
      used.add(key);
      return key;
    });
    const keysOf = (tree: object, prefix: string): string[] =>
      Object.entries(tree).flatMap(([key, value]) =>
        typeof value === "string" ? [`${prefix}.${key}`] : keysOf(value as object, `${prefix}.${key}`)
      );
    const expected = ["summary", ...keysOf(copy.needs, "needs"), ...keysOf(copy.commonFaq, "commonFaq"), ...keysOf(copy.bots, "bots"), ...keysOf(copy.sources, "sources")];
    expect([...used].sort()).toEqual(expected.sort());
  });

  it("gives every page its own questions plus the shared ones", () => {
    for (const alt of alternatives) {
      const faq = faqFor(alt);
      expect(faq.length).toBeGreaterThan(alt.faq.length);
      expect(new Set(faq.map((f) => f.q)).size).toBe(faq.length);
    }
  });
});
