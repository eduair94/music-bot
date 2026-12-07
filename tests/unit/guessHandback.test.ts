import { QueueRepeatMode } from "discord-player";
import { describe, expect, it, vi } from "vitest";

// What handing the queue to music that is already playing touches besides the queue.
vi.mock("../../services/autoplay", async (original) => ({
  ...(await original<typeof import("../../services/autoplay")>()),
  ensureAutoplayNext: vi.fn(async () => null)
}));

import { releaseQueue } from "../../services/guessGame";
import { PlayerPanelService } from "../../services/playerPanel";

vi.spyOn(PlayerPanelService.getInstance(), "announce").mockResolvedValue(undefined as never);

const preview = { title: "Guess the song", metadata: { guessGame: "game-1" } };
const userSong = { title: "Song", metadata: null };

/** The options of a 24/7 queue before the game changed them. */
const saved = { leaveOnEmpty: false, leaveOnEnd: false, leaveOnStop: false, pauseOnEmpty: true, disableHistory: false, disableFallbackStream: false };

/**
 * A 24/7 queue lent to a game, a preview still playing. As on the real
 * player, a skip or stop only asks the song to end; it is over at once when
 * the audio player is forced. `ends` is what the queue was when it ended.
 */
function lentQueue({ queued = [] as unknown[] } = {}) {
  const ends: { duringGame: boolean; historyOff: boolean; loop: QueueRepeatMode }[] = [];
  const queue: any = {
    deleted: false,
    metadata: { stay247: true, guessGame: true },
    options: { ...saved, pauseOnEmpty: false, disableHistory: true, disableFallbackStream: true },
    currentTrack: preview,
    tracks: { toArray: () => queued },
    removeTrack: vi.fn(),
    history: { tracks: { store: [] } },
    repeatMode: QueueRepeatMode.OFF,
    setRepeatMode: (mode: QueueRepeatMode) => {
      queue.repeatMode = mode;
    },
    // As on the real player: setFilters plays the current song again through the effects, setDefaults only keeps them for what plays next.
    filters: { ffmpeg: { setFilters: vi.fn(async () => true), setDefaults: vi.fn() } },
    node: {
      skip: vi.fn(() => true),
      stop: vi.fn(),
      play: vi.fn(async () => undefined),
      isPlaying: () => queue.currentTrack !== null,
      isIdle: () => queue.currentTrack === null
    },
    dispatcher: {
      audioPlayer: {
        stop: vi.fn((force?: boolean) => {
          if (!force || !queue.currentTrack) return false;
          ends.push({ duringGame: queue.metadata.guessGame, historyOff: queue.options.disableHistory, loop: queue.repeatMode });
          queue.currentTrack = null;
          return true;
        })
      }
    }
  };
  return { queue, ends };
}

// The end of a preview is the game's business: no stats, no place in the
// history a "previous" would play it from, no loop to start it again.
describe("a game handing a 24/7 queue back while a preview plays", () => {
  it("ends the preview while the queue is still the game's", async () => {
    const { queue, ends } = lentQueue();

    await releaseQueue({ queue, saved, savedPlayback: { repeatMode: QueueRepeatMode.OFF, filters: [] } });

    expect(ends).toEqual([{ duringGame: true, historyOff: true, loop: QueueRepeatMode.OFF }]);
    expect(queue.metadata.guessGame).toBe(false);
    expect(queue.options).toEqual(saved);
  });

  it("does the same when music was queued behind the preview, and keeps that music", async () => {
    const { queue, ends } = lentQueue({ queued: [userSong] });

    await releaseQueue({ queue, saved, savedPlayback: { repeatMode: QueueRepeatMode.OFF, filters: [] } });

    expect(ends).toEqual([{ duringGame: true, historyOff: true, loop: QueueRepeatMode.OFF }]);
    // A stop would empty the queue: the preview is skipped, and the player moves on to the music.
    expect(queue.node.stop).not.toHaveBeenCalled();
    expect(queue.node.play).not.toHaveBeenCalled();
  });

  it("keeps the server's effects for what plays next, without playing anything again", async () => {
    const { queue } = lentQueue({ queued: [userSong] });

    await releaseQueue({ queue, saved, savedPlayback: { repeatMode: QueueRepeatMode.OFF, filters: ["bassboost_low"] } });

    // The song behind the preview is already starting: applying the effects would start it a second time.
    expect(queue.filters.ffmpeg.setDefaults).toHaveBeenCalledWith(["bassboost_low"]);
    expect(queue.filters.ffmpeg.setFilters).not.toHaveBeenCalled();
  });

  it("applies the effects to music that took over during the game", async () => {
    const { queue } = lentQueue();
    queue.currentTrack = userSong;

    await releaseQueue({ queue, saved, savedPlayback: { repeatMode: QueueRepeatMode.OFF, filters: ["bassboost_low"] } });

    expect(queue.filters.ffmpeg.setFilters).toHaveBeenCalledWith(["bassboost_low"]);
    expect(queue.filters.ffmpeg.setDefaults).not.toHaveBeenCalled();
  });

  it("puts the server's loop back once the preview is over", async () => {
    const { queue, ends } = lentQueue();

    await releaseQueue({ queue, saved, savedPlayback: { repeatMode: QueueRepeatMode.QUEUE, filters: [] } });

    expect(ends.map((end) => end.loop)).toEqual([QueueRepeatMode.OFF]);
    expect(queue.repeatMode).toBe(QueueRepeatMode.QUEUE);
  });
});
