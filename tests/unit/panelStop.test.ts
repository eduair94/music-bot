import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/permissions", async (original) => ({
  ...(await original<typeof import("../../utils/permissions")>()),
  canUse: vi.fn(async () => ({ ok: true }))
}));
vi.mock("../../utils/actionLog", () => ({ logAction: vi.fn(async () => undefined) }));

import stopCommand from "../../commands/stop";
import { DashboardSyncService } from "../../services/dashboardSync";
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
    tracks: { size: 0 },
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

/** `/stop` typed by someone listening with the bot. */
function slashStop(): any {
  const member = { id: "user-1", voice: { channelId: "voice-1" }, guild: { members: { me: { voice: { channelId: "voice-1" } } } } };
  return {
    user: { id: "user-1" },
    guild: { id: "g1", members: { cache: new Map([["user-1", member]]) } },
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined)
  };
}

/** Stop pressed on the website: a "stop" command for this bot. */
function dashboardStop(queue: any) {
  const sync = DashboardSyncService.getInstance() as any;
  sync.playerService = { getPlayer: () => ({ nodes: { get: () => queue } }) };
  return sync.runCommand({ command: "stop", params: {} }, { id: "g1" });
}

// Wherever it is asked for, stopping means the same thing. With 24/7 on the
// bot is meant to stay in its channel: deleting the queue made it leave, and
// nothing brings it back before the next restart.
describe.each([
  ["⏹️ Stop on the player panel", (_queue: any) => run(press())],
  ["/stop", (_queue: any) => stopCommand.execute(slashStop())],
  ["Stop on the dashboard", (queue: any) => dashboardStop(queue)]
])("%s", (_name, stop) => {
  beforeEach(() => {
    getQueue.mockReset();
    stopMusic.mockClear();
    end.mockClear();
  });

  it("on a 24/7 server stops the music and stays in the channel", async () => {
    const queue = playingQueue({ stay247: true });
    getQueue.mockReturnValue(queue);

    await stop(queue);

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

    await stop(queue);

    expect(queue.delete).toHaveBeenCalled();
    expect(stopMusic).not.toHaveBeenCalled();
  });
});
