import { loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { renderCard, SCALE } from "../../services/levels/card";
import { GENRES, levelProgress, tierForLevel, TIERS } from "../../services/levels/logic";
import { existsSync } from "node:fs";
import { join } from "node:path";

const labels = {
  presents: "Bypass presents",
  level: "Level 3",
  tier: "Ticket Holder",
  progress: "10 / 100 XP",
  lineup: "Lineup",
  lineupEmpty: "Listen to fill this in.",
  stats: [
    { label: "Hours", value: "1.5" },
    { label: "Songs", value: "20" },
    { label: "Day streak", value: "2" },
    { label: "Top genre", value: "Rock" }
  ],
  footer: "bypassmusicbot.com"
};

describe("renderCard", () => {
  it("renders a PNG at the card size with long names and an empty lineup", async () => {
    const png = await renderCard({
      name: "A very long display name that has to shrink to fit the card ".repeat(2),
      avatar: null,
      progress: levelProgress(150),
      tier: tierForLevel(3),
      artists: [],
      panel: "mixed",
      poster: null,
      labels
    });
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const image = await loadImage(png);
    expect([image.width, image.height]).toEqual([Math.round(1200 * SCALE), Math.round(675 * SCALE)]);
  });

  it("ships a panel for every genre and a stamp for every tier", () => {
    const dir = join(__dirname, "..", "..", "assets", "profile");
    for (const panel of [...GENRES, "mixed"]) expect(existsSync(join(dir, "genres", `${panel}.webp`)), panel).toBe(true);
    for (const tier of TIERS) expect(existsSync(join(dir, "tiers", `${tier.stamp}.webp`)), tier.id).toBe(true);
  });
});
