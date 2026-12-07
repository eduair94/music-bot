import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import { formatScoreLines, playAgainButton } from "../../services/guessGame";

describe("playAgainButton", () => {
  it("restarts with the same genre and rounds after a finished game", () => {
    const json = playAgainButton("finished", "80s", 7)?.toJSON() as any;
    expect(json.custom_id).toBe("guessplay:again:80s:7");
    expect(json.label).toBe(en.guess.playAgainButton);
    expect(json.emoji?.name).toBe("🔁");
  });

  it("is offered after a game someone stopped", () => {
    expect(playAgainButton("stopped", "top", 5)).not.toBeNull();
  });

  it("is not offered when a new game would be refused or play to nobody", () => {
    for (const reason of ["empty", "music", "disconnected", "error"] as const) {
      expect(playAgainButton(reason, "top", 5)).toBeNull();
    }
  });
});

describe("formatScoreLines", () => {
  const entries = [
    { userId: "a", points: 180, correct: 2 },
    { userId: "b", points: 90, correct: 1 },
    { userId: "c", points: 60, correct: 1 },
    { userId: "d", points: 50, correct: 1 }
  ];

  it("gives medals to the top three and numbers the rest", () => {
    const lines = formatScoreLines(entries);
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["🥇", "🥈", "🥉", "`4.`"]);
    expect(lines[0]).toContain("<@a>");
    expect(lines[0]).toContain("180");
  });

  it("numbers from a later rank when asked", () => {
    expect(formatScoreLines([entries[3]], 11)[0].startsWith("`11.`")).toBe(true);
  });
});
