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
import { i18n } from "../../utils/i18n";

const panel = PlayerPanelService.getInstance();
const getQueue = vi.spyOn(DiscordPlayerService.getInstance(), "getQueue");
// As on the real player, the song a stop ends is over a moment later.
const SONG_ENDS_AFTER_MS = 60;
const stopMusic = vi.spyOn(DiscordPlayerService.getInstance(), "stopMusic").mockImplementation((queue: any) => {
  setTimeout(() => (queue.currentTrack = null), SONG_ENDS_AFTER_MS);
});
const end = vi.spyOn(panel, "end").mockResolvedValue(undefined);

function playingQueue(metadata: Record<string, unknown>): any {
  const queue: any = {
    guild: { id: "g1", name: "Server" },
    metadata: { autoplay: true, radio: { kind: "station" }, ...metadata },
    deleted: false,
    currentTrack: { id: "t1", title: "Song", requestedBy: { id: "user-1" } },
    tracks: { size: 0 },
    node: { isPlaying: () => queue.currentTrack !== null },
    delete: vi.fn(() => {
      queue.deleted = true;
    })
  };
  return queue;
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
  ["Stop on the dashboard", (queue: any) => dashboardStop(queue)],
  ["Stop the music and start the game, on a refused /guess start", (_queue: any) => panel.stopFor(press())]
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

describe("stopping the music for a button that is not on the panel", () => {
  beforeEach(() => {
    getQueue.mockReset();
    stopMusic.mockClear();
  });

  it("follows the Stop button's rules: a member who is not listening with the bot stops nothing", async () => {
    const queue = playingQueue({});
    getQueue.mockReturnValue(queue);
    const outsider = press();
    outsider.member.voice.channelId = "voice-2";

    await expect(panel.stopFor(outsider)).resolves.toContain(i18n.__("player.notInVoice"));

    expect(queue.delete).not.toHaveBeenCalled();
  });

  // On a 24/7 server the queue stays and the song takes a moment to end: a
  // game started the instant the stop was asked for still found music playing.
  it("is done only when the music is over, so what comes next finds the player free", async () => {
    const queue = playingQueue({ stay247: true });
    getQueue.mockReturnValue(queue);

    await expect(panel.stopFor(press())).resolves.toBeNull();

    expect(queue.currentTrack).toBeNull();
    expect(queue.node.isPlaying()).toBe(false);
  });

  it("leaves a running game alone: it is not music", async () => {
    const queue = playingQueue({ guessGame: true });
    getQueue.mockReturnValue(queue);

    await expect(panel.stopFor(press())).resolves.toBeNull();

    expect(queue.delete).not.toHaveBeenCalled();
    expect(stopMusic).not.toHaveBeenCalled();
  });

  it("has nothing to refuse when no music is left", async () => {
    getQueue.mockReturnValue(null as any);

    await expect(panel.stopFor(press())).resolves.toBeNull();
  });

  // The button stays on screen after the song it was offered for has ended.
  it("leaves a session with no song playing alone, whoever presses", async () => {
    const queue = playingQueue({});
    queue.currentTrack = null;
    getQueue.mockReturnValue(queue);
    const outsider = press();
    outsider.member.voice.channelId = "voice-2";

    await expect(panel.stopFor(outsider)).resolves.toBeNull();

    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("leaves an idle 24/7 session as it is: its autoplay and radio stay on", async () => {
    const queue = playingQueue({ stay247: true });
    queue.currentTrack = null;
    getQueue.mockReturnValue(queue);

    await expect(panel.stopFor(press())).resolves.toBeNull();

    expect(stopMusic).not.toHaveBeenCalled();
    expect(queue.metadata.autoplay).toBe(true);
    expect(queue.metadata.radio).toEqual({ kind: "station" });
  });

  // The summary is a message edit that can wait on Discord; the press has three seconds.
  it("does not wait for the panel's summary", async () => {
    const queue = playingQueue({ stay247: true });
    getQueue.mockReturnValue(queue);
    end.mockReturnValueOnce(new Promise(() => undefined));

    const stopped = await Promise.race([panel.stopFor(press()), new Promise((resolve) => setTimeout(() => resolve("waited"), 1000))]);

    expect(stopped).toBeNull();
    expect(queue.currentTrack).toBeNull();
  });
});
