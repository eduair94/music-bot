import { loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { renderArrivalCard, renderStatsCard } from "../../services/hq/cards";
import { renderCard } from "../../services/levels/card";
import { levelProgress, tierForLevel } from "../../services/levels/logic";

const size = async (png: Buffer) => {
  const image = await loadImage(png);
  return [image.width, image.height];
};

describe("the official server's cards", () => {
  it("draws a ticket without a picture and with a very long name", async () => {
    const png = await renderArrivalCard({ name: "👑 long name ".repeat(6), avatar: null, number: 12345, since: new Date() });
    expect(await size(png)).toEqual([1920, 1080]);
  });

  it("draws a week, also an empty one", async () => {
    const days = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${20 + i}`, hours: i * 3 }));
    const full = await renderStatsCard({ servers: 134, listeners: 158, songs: 3480, hours: 255, days, artists: ["A", "B", "C"] });
    const empty = await renderStatsCard({ servers: 0, listeners: 0, songs: 0, hours: 0, days: days.map((d) => ({ ...d, hours: 0 })), artists: [] });
    expect(await size(full)).toEqual([1920, 1080]);
    expect(await size(empty)).toEqual([1920, 1080]);
  });

  it("prints the crew edition differently from the plain card", async () => {
    const card = (crew: string | null) =>
      renderCard({
        name: "Name", avatar: null, progress: levelProgress(0), tier: tierForLevel(1), artists: [], panel: "mixed", poster: null, crew,
        labels: { presents: "", level: "", tier: "", progress: "", lineup: "", lineupEmpty: "", stats: [], footer: "" }
      });
    const [plain, crew] = await Promise.all([card(null), card("Bypass crew")]);
    expect(crew.equals(plain)).toBe(false);
  });
});
