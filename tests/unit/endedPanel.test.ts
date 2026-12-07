import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import { buildEndedPanel } from "../../services/playerPanel";

function buttons(container: ReturnType<typeof buildEndedPanel>): any[] {
  const json = container.toJSON() as any;
  return json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);
}

describe("buildEndedPanel", () => {
  it("offers a guess-the-song game when the queue ended", () => {
    const [button, ...rest] = buttons(buildEndedPanel("🏁 Queue ended", true));
    expect(rest).toHaveLength(0);
    expect(button.custom_id).toBe("guessplay:panel");
    expect(button.label).toBe(en.guess.panelButton);
    expect(button.emoji?.name).toBe("🎮");
  });

  it("is just the summary line otherwise", () => {
    expect(buttons(buildEndedPanel("🏁 Queue ended", false))).toHaveLength(0);
    const json = JSON.stringify(buildEndedPanel("🏁 Queue ended", false).toJSON());
    expect(json).toContain("Queue ended");
  });
});
