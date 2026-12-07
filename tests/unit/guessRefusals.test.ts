import { describe, expect, it, vi } from "vitest";
import { startGame } from "../../services/guessGame";
import { takeRefusal } from "../../services/telemetry/events";

describe("startGame refusals", () => {
  it("notes notInVoice so a refused start is not counted as using the game", async () => {
    const interaction: any = {
      guild: { id: "g1" },
      member: { voice: { channel: null } },
      reply: vi.fn(async () => undefined)
    };
    await startGame(interaction, 5, "top", "command");
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBe("notInVoice");
  });
});
