import { afterEach, describe, expect, it } from "vitest";
import { personalPosterPrompt, genrePanelPrompt, tierStampPrompt } from "../../services/levels/art";
import { POSTER_LEVEL, totalXpForLevel, TIERS } from "../../services/levels/logic";
import { posterBlock } from "../../services/levels/poster";

const NOW = Date.UTC(2026, 11, 16);
const DAY = 86_400_000;
const level = (n: number) => totalXpForLevel(n);

afterEach(() => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.VENICE_API_KEY;
});

describe("posterBlock", () => {
  it("is off without an image key", () => {
    expect(posterBlock({ xp: level(30), posterAt: null, posterLevel: 0 }, NOW)?.reason).toBe("disabled");
  });

  it("is on with only a Venice key", () => {
    process.env.VENICE_API_KEY = "vk-test";
    expect(posterBlock({ xp: level(30), posterAt: null, posterLevel: 0 }, NOW)).toBeNull();
  });

  it("waits for the unlock level", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    expect(posterBlock({ xp: level(POSTER_LEVEL) - 1, posterAt: null, posterLevel: 0 }, NOW)?.reason).toBe("level");
    expect(posterBlock({ xp: level(POSTER_LEVEL), posterAt: null, posterLevel: 0 }, NOW)).toBeNull();
  });

  it("holds a cooldown inside the same tier and says when it ends", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const made = new Date(NOW - 3 * DAY);
    const block = posterBlock({ xp: level(12), posterAt: made, posterLevel: 10 }, NOW);
    expect(block?.reason).toBe("cooldown");
    expect(block?.readyAt?.getTime()).toBe(made.getTime() + 14 * DAY);
    expect(posterBlock({ xp: level(12), posterAt: new Date(NOW - 15 * DAY), posterLevel: 10 }, NOW)).toBeNull();
  });

  it("allows a new poster right away at a new tier", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    expect(posterBlock({ xp: level(20), posterAt: new Date(NOW - DAY), posterLevel: 19 }, NOW)).toBeNull();
  });
});

describe("art prompts", () => {
  it("never asks for text or faces", () => {
    for (const prompt of [genrePanelPrompt("rock"), personalPosterPrompt(["rock", "latin"], "backstage", "cobalt blue #2a5bd7")]) {
      expect(prompt).toContain("no text");
      expect(prompt).toContain("human faces");
    }
    for (const tier of TIERS) expect(tierStampPrompt(tier.id)).toContain("No text");
  });

  it("blends up to three genres and sets the tier's scene", () => {
    const prompt = personalPosterPrompt(["rock", "latin", "jazz", "pop"], "headliner", "magenta #c2187a");
    expect(prompt).toContain("rock (");
    expect(prompt).toContain("latin (");
    expect(prompt).toContain("jazz and soul (");
    expect(prompt).not.toContain("pop (");
    expect(prompt).toContain("headliner's stage");
  });

  it("falls back to all genres when none is known", () => {
    expect(personalPosterPrompt([], "backstage", "cobalt blue #2a5bd7")).toContain("all genres (");
  });
});
