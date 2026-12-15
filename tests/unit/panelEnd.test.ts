import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/growth/nudge", () => ({ maybeShareNudge: vi.fn(async () => undefined) }));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { PlayerPanelService } from "../../services/playerPanel";

const events = new EventEmitter();
vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue({ events } as any);
const panel = PlayerPanelService.getInstance();
const end = vi.spyOn(panel, "end").mockResolvedValue(undefined);
panel.attach();

const voiceWith = (people: number) => ({ channel: { members: { filter: () => ({ size: people }) } } });
/** A queue the player just deleted: all that is left to go by is the bot's own voice state. */
const deletedQueue = (voice: unknown): any => ({ guild: { id: "g1", members: { me: { voice } } }, metadata: {}, channel: null });

describe("the panel's last line when a session goes away", () => {
  beforeEach(() => end.mockClear());

  it('is "Playback stopped" when someone ended it', () => {
    const queue = deletedQueue(voiceWith(2));

    events.emit("queueDelete", queue);

    expect(end).toHaveBeenCalledWith(queue, "stopped");
  });

  it('is "Left the voice channel" when everyone had gone', () => {
    const queue = deletedQueue(voiceWith(0));

    events.emit("queueDelete", queue);

    expect(end).toHaveBeenCalledWith(queue, "disconnected");
  });

  it('is "Left the voice channel" when the bot was disconnected', () => {
    const queue = deletedQueue({ channel: null });

    events.emit("queueDelete", queue);

    expect(end).toHaveBeenCalledWith(queue, "disconnected");
  });
});

describe("the panel when the queue runs out", () => {
  beforeEach(() => end.mockClear());
  const emptied = (): any => ({ guild: { id: "g1" }, metadata: {}, channel: null });

  it('freezes into the "ended" summary', () => {
    const queue = emptied();

    events.emit("emptyQueue", queue);

    expect(end).toHaveBeenCalledWith(queue, "ended");
  });

  it("stays while something will play on (a vote about to start its winner)", () => {
    const queue = emptied();
    panel.playOnWhen((q) => q === queue);

    events.emit("emptyQueue", queue);

    expect(end).not.toHaveBeenCalled();
    expect(panel.willPlayOn(emptied())).toBe(false);
  });

  it("stays open while /follow waits for the member's next Spotify song", () => {
    const queue: any = { guild: { id: "g2" }, metadata: { follow: { userId: "u1" } }, channel: null };

    events.emit("emptyQueue", queue);

    expect(end).not.toHaveBeenCalled();
  });
});
