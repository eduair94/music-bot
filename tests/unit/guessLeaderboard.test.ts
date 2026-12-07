import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import { buildLeaderboard } from "../../services/guessGame";

const row = (i: number) => ({ userId: `u${i}`, points: 1000 - i * 10, correct: 10, games: 3, wins: 1 });

/** All text shown in a built container. */
function text(container: ReturnType<typeof buildLeaderboard>): string {
  const json = container.toJSON() as any;
  return json.components.filter((c: any) => c.type === 10).map((c: any) => c.content).join("\n");
}

describe("buildLeaderboard", () => {
  it("lists at most ten players", () => {
    const rows = Array.from({ length: 12 }, (_, i) => row(i + 1));
    const shown = text(buildLeaderboard(rows, "month", null, "u1"));
    expect(shown).toContain("<@u10>");
    expect(shown).not.toContain("<@u11>");
  });

  it("adds the caller's own line when they are outside the top ten", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(i + 1));
    const caller = { ...row(14), rank: 14 };
    expect(text(buildLeaderboard(rows, "month", caller, "u14"))).toContain("#14");
  });

  it("adds no extra line for a caller already listed", () => {
    const rows = [row(1), row(2), row(3)];
    const shown = text(buildLeaderboard(rows, "month", { ...row(2), rank: 2 }, "u2"));
    expect(shown).not.toContain("#2 ·");
  });

  it("invites a first game when nobody has scored", () => {
    const shown = text(buildLeaderboard([], "month", null, "u1"));
    expect(shown).toContain("Nobody has scored yet");
  });

  it("names the period in the title", () => {
    expect(text(buildLeaderboard([row(1)], "all", null, "u1"))).toContain(en.guess.period.all);
    expect(text(buildLeaderboard([row(1)], "month", null, "u1"))).toContain(en.guess.period.month);
  });
});
