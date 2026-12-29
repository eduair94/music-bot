import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import { buildEndedPanel, endedSummary } from "../../services/playerPanel";

function buttons(container: ReturnType<typeof buildEndedPanel>): any[] {
  const json = container.toJSON() as any;
  return json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);
}

describe("endedSummary", () => {
  it("suggests autoplay when it was off", () => {
    expect(endedSummary(false)).toBe(`🏁 ${en.player.ended}
-# ${en.player.endedAutoplayHint}`);
  });

  it("says autoplay found nothing when it was on, instead of suggesting it", () => {
    expect(endedSummary(true)).toBe(`🏁 ${en.player.ended}
-# ${en.player.keepPlayingNothing}`);
  });
});

describe("buildEndedPanel", () => {
  it("offers a guess-the-song game when the queue ended", () => {
    const [button, ...rest] = buttons(buildEndedPanel("🏁 Queue ended", { game: true }));
    expect(rest).toHaveLength(0);
    expect(button.custom_id).toBe("guessplay:panel");
    expect(button.label).toBe(en.guess.panelButton);
    expect(button.emoji?.name).toBe("🎮");
  });

  it("offers to keep the music going, ahead of the game", () => {
    const [keep, game, ...rest] = buttons(buildEndedPanel("🏁 Queue ended", { keepPlaying: true, game: true }));
    expect(rest).toHaveLength(0);
    expect(keep.custom_id).toBe("player:keepplaying");
    expect(keep.label).toBe(en.player.keepPlaying);
    expect(keep.emoji?.name).toBe("♾️");
    expect(game.custom_id).toBe("guessplay:panel");
  });

  it("offers today's tasks after the ways to keep going, and a way to report or suggest at the end", () => {
    const ids = buttons(buildEndedPanel("🏁 Queue ended", { keepPlaying: true, game: true, pass: true, feedback: true })).map((b) => b.custom_id);
    expect(ids).toEqual(["player:keepplaying", "guessplay:panel", "rewards:open:card", "feedback:open:bug:card", "feedback:open:idea:card"]);
  });

  it("is just the summary line otherwise", () => {
    expect(buttons(buildEndedPanel("🏁 Queue ended"))).toHaveLength(0);
    const json = JSON.stringify(buildEndedPanel("🏁 Queue ended", { keepPlaying: false, game: false }).toJSON());
    expect(json).toContain("Queue ended");
  });
});
