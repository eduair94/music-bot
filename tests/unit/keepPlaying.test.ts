import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

vi.mock("../../services/autoplay", async (original) => ({
  ...(await original<typeof import("../../services/autoplay")>()),
  ensureAutoplayNext: vi.fn()
}));
vi.mock("../../utils/permissions", async (original) => ({
  ...(await original<typeof import("../../utils/permissions")>()),
  canUse: vi.fn()
}));

import { ensureAutoplayNext } from "../../services/autoplay";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { PlayerPanelService } from "../../services/playerPanel";
import { getComponentHandler } from "../../structs/componentRouter";
import { canUse } from "../../utils/permissions";

PlayerPanelService.getInstance();
const getQueue = vi.spyOn(DiscordPlayerService.getInstance(), "getQueue");
const findNext = vi.mocked(ensureAutoplayNext);
const allowed = vi.mocked(canUse);

/** A queue that ran out a moment ago: nothing playing, the bot still in voice. */
function endedQueue(metadata: Record<string, unknown> = {}): any {
  return { guild: { id: "g1", name: "Server" }, metadata, deleted: false, currentTrack: null, tracks: { size: 0 } };
}

function press({ memberChannel = "voice-1", botChannel = "voice-1" as string | null } = {}): any {
  return {
    isButton: () => true,
    inCachedGuild: () => true,
    guildId: "g1",
    user: { id: "user-1" },
    guild: { id: "g1", members: { me: { voice: { channelId: botChannel } } } },
    member: { id: "user-1", voice: { channelId: memberChannel } },
    reply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    deleteReply: vi.fn(async () => undefined)
  };
}

const run = (interaction: any) => {
  const found = getComponentHandler("player:keepplaying");
  return found!.handler(interaction, found!.args);
};
const shown = (call: any) => JSON.stringify(call.components.map((c: any) => c.toJSON()));

describe("♾️ Keep playing on the ended panel", () => {
  beforeEach(() => {
    getQueue.mockReset();
    findNext.mockReset();
    allowed.mockReset().mockResolvedValue({ ok: true } as never);
  });

  it("turns autoplay on, starts a related song and leaves the channel to the new panel", async () => {
    const queue = endedQueue();
    getQueue.mockReturnValue(queue);
    findNext.mockResolvedValue({ title: "Next song" } as never);
    const interaction = press();

    await run(interaction);

    expect(queue.metadata.autoplay).toBe(true);
    expect(allowed).toHaveBeenCalledWith(interaction.member, "loop_autoplay", expect.anything());
    expect(findNext).toHaveBeenCalledWith(queue);
    const summary = shown(interaction.update.mock.calls[0][0]);
    expect(summary).toContain(en.player.autoplayEnabled);
    expect(summary).not.toContain("custom_id");
    expect(interaction.deleteReply).toHaveBeenCalled();
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("says so when no related song was found, and leaves autoplay on for the next /play", async () => {
    const queue = endedQueue();
    getQueue.mockReturnValue(queue);
    findNext.mockResolvedValue(null);
    const interaction = press();

    await run(interaction);

    expect(queue.metadata.autoplay).toBe(true);
    expect(shown(interaction.editReply.mock.calls[0][0])).toContain(en.player.keepPlayingNothing);
    expect(interaction.deleteReply).not.toHaveBeenCalled();
  });

  it("only turns autoplay on when someone already started a song", async () => {
    const queue = { ...endedQueue(), currentTrack: { title: "Playing" } };
    getQueue.mockReturnValue(queue);
    findNext.mockResolvedValue(null);
    const interaction = press();

    await run(interaction);

    expect(queue.metadata.autoplay).toBe(true);
    expect(interaction.deleteReply).toHaveBeenCalled();
    expect(interaction.editReply).not.toHaveBeenCalled();
  });

  // Autoplay can already be on with nothing playing: an earlier press that
  // failed half-way, or /autoplay turned on after the queue ended. The button
  // must still start a song (a lookup already under way is shared, not doubled).
  it("still starts a song when autoplay was already on", async () => {
    const queue = endedQueue({ autoplay: true });
    getQueue.mockReturnValue(queue);
    findNext.mockResolvedValue({ title: "Next song" } as never);
    const interaction = press();

    await run(interaction);

    expect(findNext).toHaveBeenCalledWith(queue);
    expect(interaction.deleteReply).toHaveBeenCalled();
  });

  it("points to /play once the bot has left", async () => {
    for (const [queue, botChannel] of [[null, null], [{ ...endedQueue(), deleted: true }, "voice-1"], [endedQueue(), null]] as const) {
      getQueue.mockReturnValue(queue as never);
      const interaction = press({ botChannel });

      await run(interaction);

      expect(interaction.reply.mock.calls[0][0].content).toContain(en.player.ended);
      expect(interaction.update).not.toHaveBeenCalled();
    }
    expect(findNext).not.toHaveBeenCalled();
  });

  it("is for people in the bot's voice channel", async () => {
    const queue = endedQueue();
    getQueue.mockReturnValue(queue);
    const interaction = press({ memberChannel: "voice-2" });

    await run(interaction);

    expect(interaction.reply.mock.calls[0][0].content).toContain(en.player.notInVoice);
    expect(queue.metadata.autoplay).toBeUndefined();
    expect(findNext).not.toHaveBeenCalled();
  });

  it("follows the server's rule for loop and autoplay", async () => {
    const queue = endedQueue();
    getQueue.mockReturnValue(queue);
    allowed.mockResolvedValue({ ok: false, reason: "role", rule: { group: "loop_autoplay", access: "dj" } } as never);
    const interaction = press();

    await run(interaction);

    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(interaction.update).not.toHaveBeenCalled();
    expect(queue.metadata.autoplay).toBeUndefined();
  });

  it("waits for a guess-the-song game to end", async () => {
    const queue = endedQueue({ guessGame: true });
    getQueue.mockReturnValue(queue);
    const interaction = press();

    await run(interaction);

    expect(interaction.reply.mock.calls[0][0].content).toContain(en.player.guessRunning);
    expect(findNext).not.toHaveBeenCalled();
  });
});
