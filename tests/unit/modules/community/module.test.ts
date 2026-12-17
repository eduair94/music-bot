import { describe, expect, it } from "vitest";
import communityModule from "../../../../modules/community";
import { leaderboard, leaderboards } from "../../../../structs/leaderboards";
import { getComponentHandler } from "../../../../structs/componentRouter";
import { defaultView, matchViews } from "../../../../modules/community/services/views";
import en from "../../../../locales/en.json";

describe("community module", () => {
  it("brings /rank, /leaderboard and /match in the community category", () => {
    expect(communityModule.commands.map((c) => c.data.name)).toEqual(["rank", "leaderboard", "match"]);
    for (const command of communityModule.commands) expect(command.category).toBe("community");
  });

  it("registers its boards and buttons once, however often setup runs", async () => {
    const context = { client: {} as never, isPrimary: true };
    await communityModule.setup?.(context);
    await communityModule.setup?.(context);
    expect(leaderboards().map((b) => b.id)).toEqual(["listening", "guess"]);
    expect(getComponentHandler("community:view:111111111111111111")?.module).toBe("community");
    expect(defaultView()).toBe("listening");
  });

  it("offers every board plus the server stats in the board option", () => {
    expect(matchViews("").map((v) => v.value)).toEqual(["listening", "guess", "server"]);
    expect(matchViews("gue").map((v) => v.value)).toEqual(["guess"]);
    expect(matchViews("stats").map((v) => v.value)).toEqual(["server"]);
  });

  it("names every board it registers in the catalog", () => {
    const copy = en as unknown as Record<string, any>;
    const lookup = (key: string) => key.split(".").reduce((node, part) => node?.[part], copy);
    for (const board of leaderboards()) {
      expect(typeof lookup(board.nameKey), board.nameKey).toBe("string");
      expect(lookup(board.unitKey), board.unitKey).toContain("{value}");
    }
    expect(leaderboard("guess")?.emoji).toBeTruthy();
  });
});
