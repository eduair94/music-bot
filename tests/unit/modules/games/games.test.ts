import { describe, expect, it } from "vitest";
import en from "../../../../locales/en.json";
import { GAME_IDS, type GameResult, isGameId, launchPickKey, scorePeriods } from "../../../../shared/activityGames";
import { launchFailure } from "../../../../modules/games/services/launchLogic";
import { CARD_ROWS, rankingLines, resultCard, setupLine } from "../../../../modules/games/services/resultCard";
import { resultIdOf } from "../../../../modules/games/services/resultsPoster";

function result(players: number, overrides: Partial<GameResult> = {}): GameResult {
  return {
    matchId: "m-123456789",
    instanceId: "i-1",
    guildId: "200000000000000000",
    channelId: "300000000000000000",
    game: "quiz",
    setup: { genre: "rock", ask: "artist" },
    rounds: 8,
    players: Array.from({ length: players }, (_, i) => ({
      userId: `10000000000000000${i}`,
      name: `P${i}`,
      points: 5000 - i * 100,
      correct: 8 - (i % 8)
    })),
    finishedAt: new Date(0),
    post: { state: "pending" },
    ...overrides
  };
}

describe("/game launch", () => {
  it("explains why Discord would not open the Activity", () => {
    expect(launchFailure({ code: 10062 }, true)).toBe("expired");
    expect(launchFailure({ code: 50035 }, true)).toBe("cannotHost");
    expect(launchFailure(new Error("x"), false)).toBe("notEnabled");
    expect(launchFailure(null, null)).toBe("notEnabled");
  });

  it("has copy for every failure the member can see", () => {
    expect(en.games.launch.notEnabled).toBeTruthy();
    expect(en.games.launch.cannotHost).toBeTruthy();
    for (const id of GAME_IDS) expect(en.games.name[id]).toBeTruthy();
  });

  it("keys a /game pick by channel and member", () => {
    expect(launchPickKey("c1", "u1")).toBe("activity:launch:c1:u1");
    expect(isGameId("lyrics")).toBe(true);
    expect(isGameId("chess")).toBe(false);
  });
});

describe("results card", () => {
  it("ranks with medals, then numbers, at most CARD_ROWS rows", () => {
    const lines = rankingLines(result(14));
    expect(lines).toHaveLength(CARD_ROWS);
    expect(lines[0]).toMatch(/^🥇 <@100000000000000000> · /);
    expect(lines[3]).toMatch(/^\*\*4\.\*\* /);
    expect(lines[0]).toContain("5,000");
  });

  it("says what the match was played on", () => {
    expect(setupLine(result(1))).toBe(`${en.guess.genre.rock} · ${en.games.card.ask.artist} · 8 rounds`);
    const hol = setupLine(result(1, { game: "higherlower", setup: { market: "br" }, rounds: 5 }));
    expect(hol).toContain("🇧🇷");
    expect(hol).toContain("Brazil");
    expect(hol).toContain("5 rounds");
  });

  it("lists only scorers and counts the rest", () => {
    const many = result(13);
    many.players[12].points = 0;
    const text = JSON.stringify(resultCard(many).toJSON());
    expect(text).toContain("<@100000000000000000>");
    expect(text).not.toContain("<@1000000000000000011>");
    const none = result(2);
    for (const p of none.players) p.points = 0;
    expect(JSON.stringify(resultCard(none).toJSON())).toContain(en.games.card.nobody);
  });
});

describe("results poster", () => {
  it("accepts only well-formed result ids from Redis", () => {
    expect(resultIdOf(JSON.stringify({ id: "m-123456789" }))).toBe("m-123456789");
    expect(resultIdOf(JSON.stringify({ id: "$where" }))).toBeNull();
    expect(resultIdOf(JSON.stringify({ id: { $ne: null } }))).toBeNull();
    expect(resultIdOf("not json")).toBeNull();
  });

  it("scores into the month and all time", () => {
    expect(scorePeriods(new Date(Date.UTC(2026, 0, 31, 23)))).toEqual(["2026-01", "all"]);
  });
});
