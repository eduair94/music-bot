import { Collection } from "discord.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The player says a song "finished" when its stream ends, also after a seek
// forward (/seek, listen along joining mid-song): only the time it really
// played counts towards a scrobble.

vi.hoisted(() => {
  process.env.LASTFM_API_KEY = "key";
  process.env.LASTFM_API_SECRET = "secret";
  process.env.LINKED_ACCOUNTS_KEY = "0123456789abcdef0123456789abcdef";
});
const api = vi.hoisted(() => ({
  scrobble: vi.fn(async () => ({ accepted: 1, ignored: 0 })),
  updateNowPlaying: vi.fn(async () => undefined)
}));
vi.mock("../../shared/lastfmServer", async (original) => ({ ...(await original<object>()), ...api }));
vi.mock("../../services/lastfm/store", () => ({
  scrobblingSessions: async (ids: string[]) => new Map(ids.map((id) => [id, `sk-${id}`])),
  markLastfmBroken: async () => false
}));

import { DiscordPlayerService, type TrackLifecycleListener } from "../../services/discordPlayer";
import { startLastfmScrobbling } from "../../services/lastfm";

let listener: TrackLifecycleListener;
vi.spyOn(DiscordPlayerService.getInstance(), "onTrackEvent").mockImplementation((fn) => {
  listener = fn;
  return () => undefined;
});

const member = { id: "400000000000000001", user: { bot: false }, voice: { deaf: false } };
const queue: any = { guild: { id: "g1" }, metadata: {}, channel: { members: new Collection([[member.id, member]]) } };
const track = (id: string): any => ({ id, title: "Daft Punk - One More Time", author: "Daft Punk", durationMS: 320_000, raw: {} });

describe("Last.fm and the player's song events", () => {
  beforeAll(() => {
    vi.useFakeTimers();
    expect(startLastfmScrobbling({} as never)).toBe(true);
  });
  afterAll(() => vi.useRealTimers());

  it("does not scrobble a song that finished after a seek near its end", async () => {
    const t = track("t1");
    listener(queue, t, "start", {});
    await vi.advanceTimersByTimeAsync(10);
    listener(queue, t, "finish", { listenedMs: 20_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.scrobble).not.toHaveBeenCalled();
  });

  it("scrobbles one that played long enough", async () => {
    const t = track("t2");
    listener(queue, t, "start", {});
    await vi.advanceTimersByTimeAsync(10);
    listener(queue, t, "finish", { listenedMs: 300_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.scrobble).toHaveBeenCalledOnce();
  });
});
