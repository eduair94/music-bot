import { beforeEach, describe, expect, it, vi } from "vitest";

const ranking = vi.hoisted(() => ({ recordGame: vi.fn(), rankOf: vi.fn() }));
const rules = vi.hoisted(() => ({ isCommandDisabled: vi.fn(), serverRuleMessage: vi.fn() }));
vi.mock("../../services/guessRanking", () => ranking);
vi.mock("../../utils/serverRules", () => rules);

import { finalExtras } from "../../services/guessGame";

const game = { guildId: "g", scores: new Map([["a", { points: 180, correct: 2 }]]) };

beforeEach(() => {
  ranking.recordGame.mockReset();
  ranking.rankOf.mockReset();
  rules.isCommandDisabled.mockReset().mockResolvedValue(false);
});

describe("finalExtras", () => {
  it("returns the winner's monthly rank after saving the game", async () => {
    ranking.recordGame.mockResolvedValue(undefined);
    ranking.rankOf.mockResolvedValue({ userId: "a", points: 180, correct: 2, games: 1, wins: 1, rank: 2 });
    expect(await finalExtras(game, "finished")).toEqual({ winnerRank: 2, offerAgain: true });
    expect(ranking.recordGame).toHaveBeenCalledWith("g", [{ userId: "a", points: 180, correct: 2, games: 1, wins: 1 }]);
  });

  it("still ends the game, without a rank, when Mongo is down", async () => {
    ranking.recordGame.mockRejectedValue(new Error("connection refused"));
    expect(await finalExtras(game, "stopped")).toEqual({ winnerRank: null, offerAgain: true });
  });

  it("writes nothing for a game nobody scored in", async () => {
    expect(await finalExtras({ guildId: "g", scores: new Map() }, "finished")).toEqual({ winnerRank: null, offerAgain: true });
    expect(ranking.recordGame).not.toHaveBeenCalled();
  });

  it("hides Play again when the server disabled /guess", async () => {
    rules.isCommandDisabled.mockResolvedValue(true);
    expect((await finalExtras({ guildId: "g", scores: new Map() }, "finished")).offerAgain).toBe(false);
  });
});
