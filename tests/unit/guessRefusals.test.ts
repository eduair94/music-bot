import { afterEach, describe, expect, it, vi } from "vitest";

// No other Bypass instance is playing in the member's channel.
vi.mock("../../services/fleet/dispatcher", async (original) => ({
  ...(await original<typeof import("../../services/fleet/dispatcher")>()),
  servedByOtherInstance: vi.fn(async () => null)
}));
// No songs to play with: a start that gets through every check ends at "noTracks".
vi.mock("../../services/previewSource", async (original) => ({
  ...(await original<typeof import("../../services/previewSource")>()),
  loadPreviewPool: vi.fn(async () => [])
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { servedByOtherInstance } from "../../services/fleet/dispatcher";
import { startGame } from "../../services/guessGame";
import { takeRefusal } from "../../services/telemetry/events";

const allowed = { has: () => true };

/** A member in a voice channel the bot may join, pressing or typing in a channel the bot may write in. */
function start(guildId: string): any {
  const me = { voice: { channelId: null } };
  return {
    guild: { id: guildId, members: { me } },
    user: { id: "u1" },
    member: { id: "u1", voice: { channel: { id: "voice-1", joinable: true, permissionsFor: () => allowed } } },
    channel: { isThread: () => false, permissionsFor: () => allowed },
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined)
  };
}

afterEach(() => vi.restoreAllMocks());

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

  // "Play again" is on a public card: two members can press it in the same moment.
  it("lets only one of two starts at the same moment through", async () => {
    const service = DiscordPlayerService.getInstance();
    vi.spyOn(service, "getPlayer").mockReturnValue({} as any);
    vi.spyOn(service, "getQueue").mockReturnValue(null as any);
    // Asking the fleet who serves the channel takes a moment for both.
    let answer!: () => void;
    const asked = new Promise<null>((resolve) => (answer = () => resolve(null)));
    vi.mocked(servedByOtherInstance).mockImplementation(() => asked);
    const first = start("g-race");
    const second = start("g-race");

    const both = Promise.all([startGame(first, 5, "top", "again"), startGame(second, 5, "top", "again")]);
    answer();
    await both;

    expect(first.deferReply).toHaveBeenCalledTimes(1);
    expect(second.deferReply).not.toHaveBeenCalled();
    expect(takeRefusal(second)).toBe("alreadyRunning");
    vi.mocked(servedByOtherInstance).mockImplementation(async () => null);
  });
});
