import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  /** Redis SET NX across "bots": a key set once refuses the next caller. */
  const taken = new Set<string>();
  const strings = new Map<string, string>();
  const redis = {
    pipeline: () => {
      const ops: Array<() => unknown> = [];
      const p = {
        set: (key: string) => {
          ops.push(() => {
            if (taken.has(key)) return null;
            taken.add(key);
            return "OK";
          });
          return p;
        },
        getset: (key: string, value: string) => {
          ops.push(() => {
            const old = strings.get(key) ?? null;
            strings.set(key, value);
            return old;
          });
          return p;
        },
        expire: () => {
          ops.push(() => 1);
          return p;
        },
        exec: async () => ops.map((op) => [null, op()])
      };
      return p;
    }
  };
  return {
    taken,
    strings,
    redis,
    queues: [] as any[],
    writes: [] as Array<{ userId: string; guildId: string | null; stats: any }>,
    award: { gained: 1, streakBonus: 0, levelBefore: 1, levelAfter: 1 } as any,
    announce: vi.fn(async () => true),
    on: vi.fn()
  };
});

vi.mock("../../shared/services/redis", () => ({ getRedis: () => h.redis }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true }) } }));
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => ({ nodes: { cache: new Map(h.queues.map((q, i) => [String(i), q])) }, events: { on: h.on } }) }) },
  isGuessGameQueue: (q: any) => Boolean(q?.metadata?.guessGame)
}));
vi.mock("../../services/autoplay", () => ({ isAutoplayTrack: (t: any) => Boolean(t?.metadata?.autoplay) }));
vi.mock("../../services/levels/announce", () => ({ announceLevelUps: h.announce }));
vi.mock("../../services/levels/store", () => ({
  writeProfile: async (w: any) => {
    const { stats } = w.update({ xp: 0, day: w.day, listenXpToday: 0, requestXpToday: 0, streak: 0, bestStreak: 0, lastListenDay: null, minutes: 0, songs: 0, requests: 0, artists: [] });
    h.writes.push({ userId: w.userId, guildId: w.guildId, stats });
    return h.award;
  }
}));

import { type ListeningMinute, onActivity } from "../../structs/activityEvents";
import { LevelTracker } from "../../services/levels/tracker";

function member(id: string, opts: { bot?: boolean; selfDeaf?: boolean; serverDeaf?: boolean } = {}) {
  return { id, displayName: `name-${id}`, user: { bot: Boolean(opts.bot), username: `user-${id}` }, voice: { selfDeaf: Boolean(opts.selfDeaf), serverDeaf: Boolean(opts.serverDeaf) } };
}

function queue(guildId: string, members: any[], opts: { playing?: boolean; guess?: boolean; author?: string; id?: string } = {}) {
  return {
    deleted: false,
    connection: {},
    guild: { id: guildId },
    metadata: { guessGame: Boolean(opts.guess) },
    node: { isPlaying: () => opts.playing !== false },
    channel: { members: new Map(members.map((m) => [m.id, m])) },
    currentTrack: { id: opts.id ?? "t1", url: "u", title: "Song", author: opts.author ?? "Muse - Topic" }
  };
}

function tracker(): LevelTracker {
  const t = new (LevelTracker as any)() as LevelTracker;
  (t as any).client = { isReady: () => true };
  return t;
}

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

beforeEach(() => {
  h.taken.clear();
  h.strings.clear();
  h.queues.length = 0;
  h.writes.length = 0;
  h.award = { gained: 1, streakBonus: 0, levelBefore: 1, levelAfter: 1 };
  h.announce.mockClear();
});

describe("LevelTracker.sample", () => {
  it("pays every listener who can hear it, never bots or deafened members", async () => {
    h.queues.push(queue("g1", [member("a"), member("b", { selfDeaf: true }), member("c", { serverDeaf: true }), member("bot", { bot: true }), member("d")]));
    await tracker().sample(NOW);
    expect(h.writes.map((w) => w.userId).sort()).toEqual(["a", "d"]);
    expect(h.writes[0].stats.artists).toEqual([{ key: "muse", name: "Muse", minutes: 1 }]);
    expect(h.writes[0].guildId).toBe("g1");
  });

  it("skips paused or stopped players", async () => {
    h.queues.push(queue("g1", [member("a")], { playing: false }));
    await tracker().sample(NOW);
    expect(h.writes).toEqual([]);
  });

  it("pays a minute once when two bots sample the same person", async () => {
    h.queues.push(queue("g1", [member("a")]));
    await tracker().sample(NOW);
    await tracker().sample(NOW + 5_000);
    expect(h.writes).toHaveLength(1);
    await tracker().sample(NOW + 60_000);
    expect(h.writes).toHaveLength(2);
  });

  it("gives guess-game minutes XP but no artist or song", async () => {
    h.queues.push(queue("g1", [member("a")], { guess: true }));
    await tracker().sample(NOW);
    expect(h.writes[0].stats).toMatchObject({ minutes: 1, songs: 0, artists: [] });
  });

  it("counts a song once per person, then again when it changes", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")], { id: "t1" });
    h.queues.push(q);
    await t.sample(NOW);
    await t.sample(NOW + 60_000);
    q.currentTrack.id = "t2";
    await t.sample(NOW + 120_000);
    expect(h.writes.map((w) => w.stats.songs)).toEqual([1, 0, 1]);
  });

  it("announces level-ups per server", async () => {
    h.award = { gained: 11, streakBonus: 10, levelBefore: 1, levelAfter: 2 };
    h.queues.push(queue("g1", [member("a"), member("b")]));
    await tracker().sample(NOW);
    expect(h.announce).toHaveBeenCalledTimes(1);
    expect((h.announce.mock.calls[0] as any)[1]).toEqual([
      { userId: "a", name: "name-a", from: 1, to: 2 },
      { userId: "b", name: "name-b", from: 1, to: 2 }
    ]);
  });
});

describe("listening-minute event", () => {
  it("tells subscribers once per server and minute, with only the people this bot paid", async () => {
    const heard: ListeningMinute[] = [];
    const off = onActivity("listenMinute", (m) => void heard.push(m));
    const q = queue("g1", [member("a"), member("b", { selfDeaf: true }), member("c")], { author: "Muse - Topic" });
    (q.channel as any).id = "vc1";
    h.queues.push(q);
    // "c" was already paid for this minute by another bot.
    h.taken.add(`levels:min:c:${Math.floor(NOW / 60_000)}`);
    await tracker().sample(NOW);
    await tracker().sample(NOW + 5_000);
    off();
    expect(heard).toEqual([{ guildId: "g1", channelId: "vc1", at: NOW, artist: "Muse", userIds: ["a"] }]);
  });

  it("keeps sampling when a subscriber throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const off = onActivity("listenMinute", () => {
      throw new Error("boom");
    });
    h.queues.push(queue("g1", [member("a")]));
    await tracker().sample(NOW);
    off();
    expect(h.writes).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("songs heard across bots", () => {
  it("counts a song once even when a different bot wins the next minute", async () => {
    const q = queue("g1", [member("a")], { id: "t1" });
    h.queues.push(q);
    await tracker().sample(NOW);
    await tracker().sample(NOW + 60_000);
    expect(h.writes.map((w) => w.stats.songs)).toEqual([1, 0]);
  });
});

describe("request XP", () => {
  async function startSong(t: LevelTracker, q: any, track: any) {
    await (t as any).onSongStart(q, track);
  }

  it("pays a requested song once, not on every loop", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    const track = { id: "t1", url: "u", author: "Muse", title: "x", requestedBy: { id: "a", bot: false, username: "a" } };
    await startSong(t, q, track);
    await startSong(t, q, track);
    expect(h.writes).toHaveLength(1);
    await startSong(t, q, { ...track, id: "t2" });
    expect(h.writes).toHaveLength(2);
  });

  it("pays nothing for autoplay picks or bots", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    await startSong(t, q, { id: "t1", metadata: { autoplay: true }, requestedBy: { id: "a", bot: false } });
    await startSong(t, q, { id: "t2", requestedBy: { id: "b", bot: true } });
    expect(h.writes).toEqual([]);
  });
});
