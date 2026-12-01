import { describe, expect, it } from "vitest";
import landing from "../../messages/en/landing.json";
import { FAQ_IDS, faqs } from "./faq";

/** The site renders the FAQ from the catalog; the assistant and /help read this file. They must agree. */
describe("FAQ copy in messages/en/landing.json", () => {
  const items = landing.client.faq.items as Record<string, { question: string; answer: string }>;
  const plain = (s: string | undefined) => s?.replace(/’/g, "'");

  it("has one entry per question, same words", () => {
    expect(new Set(faqs.map((f) => f.id)).size).toBe(faqs.length);
    expect([...FAQ_IDS]).toEqual(faqs.map((f) => f.id));
    expect(Object.keys(items).sort()).toEqual(faqs.map((f) => f.id).sort());
    for (const faq of faqs) {
      expect(plain(items[faq.id]?.question), faq.id).toBe(faq.question);
      expect(plain(items[faq.id]?.answer), faq.id).toBe(faq.answer);
    }
  });
});
