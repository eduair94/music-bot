import { describe, expect, it } from "vitest";
import { REVIEWS_SHOWN, toTrustpilotPage, TRUSTPILOT } from "./trustpilot-shape";

const review = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  rating: 5,
  title: "Great sound",
  text: "Four  channels at once.\n",
  language: "en",
  isPending: false,
  dates: { publishedDate: "2026-12-20T10:00:00.000Z" },
  consumer: { displayName: "Ana" },
  ...over,
});
const answer = (reviews: unknown[], unit: Record<string, unknown> = {}) => ({
  data: { pageProps: { businessUnit: { numberOfReviews: reviews.length, trustScore: 4.2, ...unit }, reviews } },
});
const on = (day: string) => ({ dates: { publishedDate: `2026-12-${day}T00:00:00.000Z` } });

describe("toTrustpilotPage", () => {
  it("keeps what the page shows, with the spaces tidied", () => {
    expect(toTrustpilotPage(answer([review()]))).toEqual({
      total: 1,
      score: 4.2,
      reviews: [
        { id: "a1", rating: 5, author: "Ana", title: "Great sound", text: "Four channels at once.", publishedAt: "2026-12-20T10:00:00.000Z", language: "en" },
      ],
    });
  });

  it("shows the latest ones whatever their stars", () => {
    const many = Array.from({ length: REVIEWS_SHOWN + 3 }, (_, i) => review({ id: `r${i}`, rating: (i % 5) + 1, ...on(String(10 + i)) }));
    const page = toTrustpilotPage(answer(many))!;
    expect(page.reviews.map(({ id }) => id)).toEqual(["r8", "r7", "r6", "r5", "r4", "r3"]);
    expect(page.reviews.map(({ rating }) => rating)).toEqual([4, 3, 2, 1, 5, 4]);
    expect(page.total).toBe(9);
  });

  it("drops a title that only repeats the text, and uses the title when there is no text", () => {
    const shown = (over: Record<string, unknown>) => toTrustpilotPage(answer([review(over)]))!.reviews[0];
    expect(shown({ title: "Four channels…", text: "Four channels at once." })).toMatchObject({ title: null, text: "Four channels at once." });
    expect(shown({ title: "Works", text: null })).toMatchObject({ title: null, text: "Works" });
  });

  it("leaves out a review it can't read or that is pending, not the whole page", () => {
    const page = toTrustpilotPage(
      answer([review(), review({ id: "b", rating: 9 }), review({ id: "c", isPending: true }), review({ id: "d", dates: {} }), review({ id: "e", title: "", text: "" }), null], { numberOfReviews: 12 }),
    )!;
    expect(page.reviews.map(({ id }) => id)).toEqual(["a1"]);
    expect(page.total).toBe(12);
  });

  it("has no score and no reviews when nobody wrote yet", () => {
    expect(toTrustpilotPage(answer([], { trustScore: 0 }))).toEqual({ total: 0, score: null, reviews: [] });
  });

  it("never counts fewer reviews than it shows", () => {
    expect(toTrustpilotPage(answer([review()], { numberOfReviews: 0, trustScore: 0 }))).toMatchObject({ total: 1, score: null });
  });

  it("is null when the answer is not a Trustpilot page", () => {
    for (const body of [null, "x", {}, { error: "Unauthorized" }, { data: { pageProps: { reviews: [] } } }]) expect(toTrustpilotPage(body)).toBeNull();
  });

  it("leaves unknown names and odd language tags empty", () => {
    expect(toTrustpilotPage(answer([review({ consumer: null, language: '"><b' })]))!.reviews[0]).toMatchObject({ author: null, language: null });
  });
});

it("links to this site's page", () => {
  expect(TRUSTPILOT.profile).toBe("https://www.trustpilot.com/review/bypassmusicbot.com");
  expect(TRUSTPILOT.write).toBe("https://www.trustpilot.com/evaluate/bypassmusicbot.com");
});
