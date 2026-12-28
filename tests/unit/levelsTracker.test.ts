import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  /** Redis SET NX across "bots": a key set once refuses the next caller. */
  const taken = new Set<string>();
  const strings = new Map<string, string>();
  const redis = {
    pipeline: () => {
      const ops: Array<() => unknown> = [];
      const p = {
        set: (key: string, value: string) => {
          ops.push(() => {
            if (taken.has(key) || strings.has(key)) return null;
            if (key.startsWith("levels:seen:")) strings.set(key, value);
            else taken.add(key);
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
        sadd: (key: string, member: string) => {
          ops.push(() => {
            const id = `${key} ${member}`;
            if (taken.has(id)) return 0;
            taken.add(id);
            return 1;
          });
          return p;
        },
        get: (key: string) => {
          ops.push(() => strings.get(key) ?? null);
          return p;
        },
        expire: () => {
          ops.push(() => 1);
          return p;
        },
        exec: async () => ops.map((op) => [null, op()])
      };
      return p;
    },
    set: async (key: string, value: string) => void strings.set(key, value)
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
import { IDLE_AFTER_MS, noteSign, onInteraction, onVoiceState } from "../../services/levels/presence";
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
    currentTrack: { id: "x", url: opts.id ?? "t1", title: "Song", author: opts.author ?? "Muse - Topic" }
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
    q.currentTrack.url = "t2";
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

describe("silence pays nothing", () => {
  const silent: Array<[string, (q: any) => void]> = [
    ["the bot is muted by the server", (q) => (q.guild.members = { me: { voice: { serverMute: true } } })],
    ["the bot sits in a stage's audience", (q) => (q.guild.members = { me: { voice: { suppress: true } } })],
    ["the volume is 0", (q) => (q.node.volume = 0)],
    ["it plays in the server's AFK channel, where nobody hears anything", (q) => Object.assign(q.guild, { afkChannelId: "afk" }) && (q.channel.id = "afk")]
  ];
  it.each(silent)("%s", async (_name, silence) => {
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    silence(q);
    await tracker().sample(NOW);
    expect(h.writes).toEqual([]);
  });

  it("still pays when the bot can be heard", async () => {
    const q = queue("g1", [member("a")]) as any;
    q.guild.members = { me: { voice: { serverMute: false, suppress: false } } };
    q.node.volume = 1;
    h.queues.push(q);
    await tracker().sample(NOW);
    expect(h.writes).toHaveLength(1);
  });
});

describe("songs a person asked for", () => {
  const MIN = 60_000;
  let asked: string[];
  /** The player gives every added song an id of its own, the same song too. */
  let added = 0;
  let off: () => void;
  beforeEach(() => {
    asked = [];
    off = onActivity("songRequested", ({ userId }) => void asked.push(userId));
  });
  afterEach(() => off());

  function play(q: any, id: string, by: string, extra: object = {}) {
    q.currentTrack = { id: `added-${++added}`, url: id, title: id, author: "Muse", requestedBy: { id: by, bot: false, username: by }, ...extra };
  }
  const requests = () => h.writes.reduce((n, w) => n + w.stats.requests, 0);

  it("count when the person hears them, once however long they last", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    play(q, "t1", "a");
    await t.sample(NOW);
    await t.sample(NOW + MIN);
    expect(asked).toEqual(["a"]);
    expect(requests()).toBe(1);
    play(q, "t2", "a");
    await t.sample(NOW + 2 * MIN);
    expect(asked).toEqual(["a", "a"]);
  });

  it("queueing a hundred songs and skipping through them earns one a minute at most", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    (t as any).client = null;
    t.start({ isReady: () => true, on: () => undefined } as any);
    const started = h.on.mock.calls.filter(([event]) => event === "playerStart").map(([, run]) => run);
    for (let i = 0; i < 100; i++) {
      play(q, `s${i}`, "a");
      for (const run of started) await run(q, q.currentTrack);
    }
    await t.sample(NOW);
    t.stop();
    expect(asked).toEqual(["a"]);
    expect(requests()).toBe(1);
  });

  it("two songs on loop count once each in a day, whichever bot plays them, and again the next day", async () => {
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    for (let i = 0; i < 6; i++) {
      play(q, i % 2 ? "t1" : "t2", "a");
      await tracker().sample(NOW + i * MIN);
    }
    expect(asked).toHaveLength(2);
    await noteSign("a", NOW + 24 * 60 * MIN);
    play(q, "t1", "a");
    await tracker().sample(NOW + 24 * 60 * MIN);
    expect(asked).toHaveLength(3);
  });

  it("the same song added again, with another id or a time in the link, is the same song", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    const links = ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=5", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=9"];
    for (const [i, url] of links.entries()) {
      play(q, url, "a");
      await t.sample(NOW + i * MIN);
    }
    expect(asked).toEqual(["a"]);
    expect(h.writes.reduce((n, w) => n + w.stats.songs, 0)).toBe(1);
  });

  it("one file with something else after the ? each time is one song, also with a made-up video id", async () => {
    const t = tracker();
    const q = queue("g1", [member("a")]);
    h.queues.push(q);
    for (let i = 1; i <= 4; i++) {
      play(q, `https://files.example/song.mp3?v=aaaaaaaaaa${i}`, "a");
      await t.sample(NOW + i * MIN);
    }
    expect(asked).toEqual(["a"]);
  });

  it("don't count for someone who isn't there to hear them, nor for autoplay picks or bots", async () => {
    const t = tracker();
    const q = queue("g1", [member("a"), member("d", { selfDeaf: true })]);
    h.queues.push(q);
    play(q, "t1", "gone");
    await t.sample(NOW);
    play(q, "t2", "d");
    await t.sample(NOW + MIN);
    play(q, "t3", "a", { metadata: { autoplay: true } });
    await t.sample(NOW + 2 * MIN);
    expect(asked).toEqual([]);
  });
});

describe("an account left in the channel", () => {
  const voice = (over: object = {}) => ({ id: "a", channelId: "vc1", member: { user: { bot: false } }, selfMute: false, selfDeaf: false, selfVideo: false, streaming: false, serverMute: false, ...over }) as any;
  const paidAt = async (t: LevelTracker, at: number) => {
    const before = h.writes.length;
    await t.sample(at);
    return h.writes.length > before;
  };

  it("stops earning once nobody has shown up for hours, and goes on at the next sign", async () => {
    const t = tracker();
    h.queues.push(queue("g1", [member("a")]));
    await noteSign("a", NOW);
    expect(await paidAt(t, NOW + IDLE_AFTER_MS - 60_000)).toBe(true);
    expect(await paidAt(t, NOW + IDLE_AFTER_MS)).toBe(false);
    expect(await paidAt(t, NOW + 3 * 86_400_000)).toBe(false);
    await noteSign("a", NOW + 3 * 86_400_000);
    expect(await paidAt(t, NOW + 3 * 86_400_000 + 60_000)).toBe(true);
  });

  it("someone already there when the bot starts counts from then, not for ever", async () => {
    const t = tracker();
    h.queues.push(queue("g1", [member("a")]));
    expect(await paidAt(t, NOW)).toBe(true);
    expect(await paidAt(t, NOW + IDLE_AFTER_MS)).toBe(false);
  });

  it("joining, their own mute and any button are signs; a moderator's mute, leaving and bots are not", () => {
    const seen = () => h.strings.delete("levels:seen:a");
    onVoiceState(voice(), voice({ serverMute: true }));
    onVoiceState(voice(), voice());
    onVoiceState(voice(), voice({ channelId: null }));
    onVoiceState(voice({ channelId: null }), voice({ member: { user: { bot: true } } }));
    expect(seen()).toBe(false);
    onVoiceState(voice({ channelId: null }), voice());
    expect(seen()).toBe(true);
    onVoiceState(voice(), voice({ selfMute: true }));
    expect(seen()).toBe(true);
    onInteraction({ user: { id: "a" } } as any);
    expect(seen()).toBe(true);
  });
});
