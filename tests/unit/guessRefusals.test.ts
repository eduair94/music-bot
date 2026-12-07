import { describe, expect, it, vi } from "vitest";

// No other Bypass instance is playing in the member's channel.
vi.mock("../../services/fleet/dispatcher", async (original) => ({
  ...(await original<typeof import("../../services/fleet/dispatcher")>()),
  servedByOtherInstance: vi.fn(async () => null)
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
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

  // Seen in prod: /guess start while a song played, then /stop, then /guess start again.
  it("offers to stop the music when music is what stands in the way", async () => {
    const service = DiscordPlayerService.getInstance();
    vi.spyOn(service, "getPlayer").mockReturnValue({} as any);
    vi.spyOn(service, "getQueue").mockReturnValue({ deleted: false, currentTrack: { title: "Song" }, node: { isPlaying: () => true } } as any);
    const interaction: any = {
      guild: { id: "g1" },
      member: { voice: { channel: { id: "voice-1" } } },
      reply: vi.fn(async () => undefined)
    };

    await startGame(interaction, 7, "80s", "command");

    expect(takeRefusal(interaction)).toBe("musicPlaying");
    const reply = interaction.reply.mock.calls[0][0];
    const buttons = reply.components.flatMap((row: any) => row.components.map((button: any) => button.data.custom_id));
    // The game that was asked for, one press away.
    expect(buttons).toEqual(["guessplay:stop:80s:7"]);
  });
});
