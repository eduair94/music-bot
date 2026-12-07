import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/permissions", async (original) => ({
  ...(await original<typeof import("../../utils/permissions")>()),
  canUse: vi.fn(async () => ({ ok: true }))
}));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { PlayerPanelService } from "../../services/playerPanel";
import { getComponentHandler } from "../../structs/componentRouter";

const panel = PlayerPanelService.getInstance();
const getQueue = vi.spyOn(DiscordPlayerService.getInstance(), "getQueue");
const stopMusic = vi.spyOn(DiscordPlayerService.getInstance(), "stopMusic").mockImplementation(() => undefined);
const end = vi.spyOn(panel, "end").mockResolvedValue(undefined);

function playingQueue(metadata: Record<string, unknown>): any {
  return {
    guild: { id: "g1", name: "Server" },
    metadata: { autoplay: true, radio: { kind: "station" }, ...metadata },
    deleted: false,
    currentTrack: { id: "t1", title: "Song", requestedBy: { id: "user-1" } },
    delete: vi.fn()
  };
}

function press(): any {
  return {
    isButton: () => true,
    inCachedGuild: () => true,
    guildId: "g1",
    user: { id: "user-1" },
    guild: { id: "g1", members: { me: { voice: { channelId: "voice-1" } } } },
    member: { id: "user-1", voice: { channelId: "voice-1" } },
    reply: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined)
  };
}

const run = (interaction: any) => {
  const found = getComponentHandler("player:stop");
  return found!.handler(interaction, found!.args);
};

describe("⏹️ Stop on the player panel", () => {
  beforeEach(() => {
    getQueue.mockReset();
    stopMusic.mockClear();
    end.mockClear();
  });

  it("on a 24/7 server stops the music and stays in the channel", async () => {
    const queue = playingQueue({ stay247: true });
    getQueue.mockReturnValue(queue);

    await run(press());

    expect(stopMusic).toHaveBeenCalledWith(queue);
    expect(queue.delete).not.toHaveBeenCalled();
    expect(queue.metadata.autoplay).toBe(false);
    expect(queue.metadata.radio).toBeUndefined();
    expect(end).toHaveBeenCalledWith(queue, "stopped");
    // Asked for before the music stops: the queue reports itself empty while
    // it does, and the first summary asked for is the one the panel shows.
    expect(end.mock.invocationCallOrder[0]).toBeLessThan(stopMusic.mock.invocationCallOrder[0]);
  });

  it("anywhere else ends the session", async () => {
    const queue = playingQueue({});
    getQueue.mockReturnValue(queue);

    await run(press());

    expect(queue.delete).toHaveBeenCalled();
    expect(stopMusic).not.toHaveBeenCalled();
  });
});
