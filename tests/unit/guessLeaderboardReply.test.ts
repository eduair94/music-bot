import { describe, expect, it, vi } from "vitest";

const ranking = vi.hoisted(() => ({
  topScores: vi.fn(async () => {
    throw new Error("connection refused");
  }),
  rankOf: vi.fn(async () => null),
  recordGame: vi.fn()
}));
vi.mock("../../services/guessRanking", () => ranking);

import en from "../../locales/en.json";
import { showLeaderboard } from "../../services/guessGame";

describe("showLeaderboard", () => {
  it("acknowledges Discord at once, then explains when Mongo is down", async () => {
    const order: string[] = [];
    const interaction: any = {
      guildId: "g",
      user: { id: "u" },
      deferReply: vi.fn(async () => order.push("defer")),
      editReply: vi.fn(async () => order.push("edit")),
      reply: vi.fn(async () => order.push("reply"))
    };
    await showLeaderboard(interaction, "month");
    expect(order).toEqual(["defer", "edit"]);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining(en.guess.leaderboardUnavailable) }));
  });
});
