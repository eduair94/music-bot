import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type Locale, LOCALES } from "@/i18n/locales";
import { TRUSTPILOT, type TrustpilotPage } from "@/lib/trustpilot-shape";
import Reviews from "./Reviews";

const MESSAGES = join(__dirname, "../../../messages");
const landing = (locale: Locale) =>
  locale === "en"
    ? JSON.parse(readFileSync(join(MESSAGES, "en/landing.json"), "utf8"))
    : JSON.parse(readFileSync(join(MESSAGES, `${locale}.json`), "utf8")).landing;

function render(page: TrustpilotPage, locale: Locale = "en") {
  const errors: unknown[] = [];
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={{ landing: landing(locale) }} onError={(e) => errors.push(e)}>
      <Reviews page={page} />
    </NextIntlClientProvider>,
  );
  expect(errors).toEqual([]);
  return html;
}

const PAGE: TrustpilotPage = {
  total: 12,
  score: 3.1,
  reviews: [
    { id: "bad", rating: 1, author: "Leo", title: "Stopped", text: "It went <quiet>.", publishedAt: "2026-12-20T10:00:00.000Z", language: "en" },
    { id: "good", rating: 5, author: null, title: null, text: "Sounds great.", publishedAt: "2026-12-01T10:00:00.000Z", language: null },
  ],
};

describe("Reviews", () => {
  it("shows the bad and the good, each with its stars, name, date and source", () => {
    const html = render(PAGE);
    expect(html).toContain("12 reviews, with a score of 3.1 out of 5.");
    expect(html).toContain('aria-label="1 out of 5 stars"');
    expect(html).toContain('aria-label="5 out of 5 stars"');
    expect(html).toContain("It went &lt;quiet&gt;.");
    expect(html).toContain("Leo");
    expect(html).toContain("Anonymous");
    expect(html).toContain("Dec 20, 2026");
    for (const url of [TRUSTPILOT.review("bad"), TRUSTPILOT.review("good"), TRUSTPILOT.profile, TRUSTPILOT.write]) expect(html).toContain(`href="${url}"`);
  });

  it("only invites while nobody has written", () => {
    const html = render({ total: 0, score: null, reviews: [] });
    expect(html).toContain("Nobody has written about Bypass there yet.");
    expect(html).toContain(TRUSTPILOT.write);
    expect(html).not.toContain(TRUSTPILOT.profile);
    expect(html).not.toContain("<li");
  });

  it("has its text in every language", () => {
    for (const locale of LOCALES) {
      const html = render(PAGE, locale);
      expect(html, locale).toContain(new Intl.NumberFormat(locale, { minimumFractionDigits: 1 }).format(3.1));
      if (locale !== "en") expect(html, locale).not.toContain("See all reviews");
    }
  });
});
