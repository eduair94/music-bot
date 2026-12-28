import { Collection } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResumeSnapshot } from "../../services/resume/logic";
import { isUnchosenPick } from "../../services/autoplay";
import { forgetSessions, keepSessions, ResumePanels, ResumeStore, restoreSessions, reviveSession, saveSessions } from "../../services/resume/sessions";

const client = { user: { id: "bot-1" } } as any;

const track = (id: string) => ({
  title: `Song ${id}`,
  author: "Artist",
  url: `https://www.youtube.com/watch?v=${id}`,
  thumbnail: "",
  durationMS: 240_000,
  source: "youtube",
  requestedBy: { id: "user-1" }
});

const people = (...ids: string[]) => new Collection(ids.map((id) => [id, { id, user: { bot: id.startsWith("bot") } }] as const));

function fakeQueue(guildId: string, over: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}): any {
  const queue: any = {
    deleted: false,
    guild: { id: guildId },
    channel: { id: `voice-${guildId}`, members: people("user-1", "bot-1") },
    metadata: { channel: { id: `text-${guildId}` }, autoplay: true, audioBitrate: 256, autoplaySeen: new Set(["seen-1"]), ...metadata },
    currentTrack: track("aaaaaaaaaaa"),
    tracks: { toArray: () => [track("bbbbbbbbbbb")] },
    // Nightcore: the song is further along than its stream.
    node: { getTimestamp: (stream?: boolean) => ({ current: { value: stream ? 50_000 : 61_000 } }), volume: 70 },
    dispatcher: { paused: false },
    repeatMode: 2,
    filters: { ffmpeg: { getFiltersEnabled: () => ["nightcore"] } },
    delete: vi.fn(() => {
      queue.deleted = true;
    }),
    ...over
  };
  return queue;
}

function memoryStore(initial: ResumeSnapshot[] = []) {
  const state = { saved: initial, replaced: 0 };
  const store: ResumeStore = {
    replace: vi.fn(async (_botId, snapshots) => {
      state.saved = snapshots;
      state.replaced++;
    }),
    update: vi.fn(async (_botId, { saved, moved, ended }) => {
      const rest = state.saved.filter((s) => !ended.includes(s.guildId) && !saved.some((n) => n.guildId === s.guildId));
      state.saved = [...rest.map((s) => ({ ...s, ...moved.find((m) => m.guildId === s.guildId) })), ...saved];
    }),
    take: vi.fn(async () => {
      const taken = state.saved;
      state.saved = [];
      return taken;
    })
  };
  return { store, state };
}

function fakePanels(): ResumePanels & { ended: string[] } {
  const ended: string[] = [];
  return {
    ended,
    panelRef: (guildId) => ({ channelId: `text-${guildId}`, messageId: `panel-${guildId}` }),
    end: async (queue) => {
      // The panel is frozen while the session is still there.
      expect(queue.deleted).toBe(false);
      ended.push(queue.guild.id);
    }
  };
}

describe("saveSessions", () => {
  it("saves each live session, says so on its panel and stops it there", async () => {
    const { store, state } = memoryStore();
    const panels = fakePanels();
    const queues = [fakeQueue("g1"), fakeQueue("g2", { currentTrack: null, repeatMode: 0 })];

    expect(await saveSessions(client, { store, panels, queues: () => queues })).toBe(2);

    expect(store.replace).toHaveBeenCalledWith("bot-1", expect.any(Array));
    expect(state.saved[0]).toMatchObject({
      botId: "bot-1",
      guildId: "g1",
      voiceChannelId: "voice-g1",
      textChannelId: "text-g1",
      panel: { channelId: "text-g1", messageId: "panel-g1" },
      positionMs: 61_000,
      streamMs: 50_000,
      paused: false,
      volume: 70,
      repeatMode: 2,
      autoplay: true,
      autoplaySeen: ["seen-1"],
      audioBitrate: 256,
      filters: ["nightcore"]
    });
    expect(state.saved[0].current?.url).toContain("aaaaaaaaaaa");
    expect(state.saved[1]).toMatchObject({ guildId: "g2", current: null, positionMs: 0, streamMs: 0 });
    expect(queues.map((q) => q.metadata.restarting)).toEqual([true, true]);
    expect(panels.ended).toEqual(["g1", "g2"]);
    // Nothing plays on, or changes, between the save and the end of the shutdown.
    expect(queues.map((q) => q.deleted)).toEqual([true, true]);
  });

  it("keeps a pause someone made, not one from an empty room", async () => {
    const { store, state } = memoryStore();
    const queues = [
      fakeQueue("held", { dispatcher: { paused: true } }),
      fakeQueue("empty", { dispatcher: { paused: true }, channel: { id: "voice-empty", members: people("bot-1") } })
    ];

    await saveSessions(client, { store, panels: fakePanels(), queues: () => queues });

    expect(state.saved.map((s) => s.paused)).toEqual([true, false]);
  });

  it("saves the volume people set even between two songs", async () => {
    const { store, state } = memoryStore();
    // With no stream running the player reports 100; what was set is kept with the filters.
    const queue = fakeQueue("g1", {
      currentTrack: null,
      node: { getTimestamp: () => null, volume: 100 },
      filters: { ffmpeg: { getFiltersEnabled: () => [] }, _lastFiltersCache: { volume: 35 } }
    });

    await saveSessions(client, { store, panels: fakePanels(), queues: () => [queue] });

    expect(state.saved[0].volume).toBe(35);
  });

  it("leaves guess games, deleted queues and idle queues alone, and still clears old snapshots", async () => {
    const { store, state } = memoryStore([{ guildId: "stale" } as ResumeSnapshot]);
    const panels = fakePanels();
    const queues = [
      fakeQueue("game", {}, { guessGame: true }),
      fakeQueue("gone", { deleted: true }),
      fakeQueue("idle", { currentTrack: null, tracks: { toArray: () => [] } })
    ];

    expect(await saveSessions(client, { store, panels, queues: () => queues })).toBe(0);

    expect(state.saved).toEqual([]);
    expect(state.replaced).toBe(1);
    expect(queues.some((q) => q.metadata.restarting)).toBe(false);
    expect(panels.ended).toEqual([]);
    expect(queues.map((q) => q.delete.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("promises nothing on the panel, and keeps playing, when the save failed", async () => {
    const panels = fakePanels();
    const queue = fakeQueue("g1");
    const store: ResumeStore = { replace: vi.fn().mockRejectedValue(new Error("database not connected")), update: vi.fn(), take: vi.fn() };

    expect(await saveSessions(client, { store, panels, queues: () => [queue] })).toBe(0);

    expect(queue.metadata.restarting).toBeUndefined();
    expect(panels.ended).toEqual([]);
    expect(queue.delete).not.toHaveBeenCalled();
  });

  it("saves the other sessions when one cannot be read", async () => {
    const { store, state } = memoryStore();
    const broken = fakeQueue("broken", {
      node: {
        getTimestamp: () => {
          throw new Error("no dispatcher");
        }
      }
    });

    expect(await saveSessions(client, { store, panels: fakePanels(), queues: () => [broken, fakeQueue("g2")] })).toBe(1);
    expect(state.saved.map((s) => s.guildId)).toEqual(["g2"]);
    expect(broken.delete).not.toHaveBeenCalled();
  });

  it("does nothing before the bot is logged in", async () => {
    const { store } = memoryStore();
    expect(await saveSessions({ user: null } as any, { store, panels: fakePanels(), queues: () => [fakeQueue("g1")] })).toBe(0);
    expect(store.replace).not.toHaveBeenCalled();
  });
});

describe("sessions kept while they play", () => {
  const MINUTE = 60_000;
  const ROUND = 15_000;
  const quiet = async () => {
    // Stops the timers of the test before.
    await forgetSessions(client, memoryStore().store);
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
  afterEach(quiet);

  const start = (queues: any[], store: ResumeStore) => {
    vi.useFakeTimers();
    keepSessions(client, { store, panels: fakePanels(), queues: () => queues });
  };

  it("stores what plays, from a minute after the start, and leaves the music alone", async () => {
    const { store, state } = memoryStore();
    const queue = fakeQueue("g1");
    start([queue], store);

    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(store.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(state.saved).toEqual([expect.objectContaining({ guildId: "g1", positionMs: 61_000, checkpoint: true, crashes: 0 })]);
    expect(queue.delete).not.toHaveBeenCalled();
    expect(queue.metadata.restarting).toBeUndefined();
  });

  it("then writes only the position, until something else changes or the session ends", async () => {
    const { store, state } = memoryStore();
    const queue = fakeQueue("g1");
    const queues = [queue];
    start(queues, store);
    const last = () => vi.mocked(store.update).mock.calls.at(-1)![1];

    await vi.advanceTimersByTimeAsync(MINUTE);
    queue.node.getTimestamp = () => ({ current: { value: 76_000 } });
    await vi.advanceTimersByTimeAsync(ROUND);
    expect(last()).toEqual({ saved: [], moved: [{ guildId: "g1", savedAt: expect.any(Date), positionMs: 76_000, streamMs: 76_000 }], ended: [] });
    expect(state.saved[0].positionMs).toBe(76_000);

    queue.repeatMode = 0;
    await vi.advanceTimersByTimeAsync(ROUND);
    expect(last().saved).toHaveLength(1);

    queues.pop();
    await vi.advanceTimersByTimeAsync(ROUND);
    expect(last()).toEqual({ saved: [], moved: [], ended: ["g1"] });
    expect(state.saved).toEqual([]);

    // Nothing plays, nothing stored: nothing to write.
    const writes = vi.mocked(store.update).mock.calls.length;
    await vi.advanceTimersByTimeAsync(4 * ROUND);
    expect(store.update).toHaveBeenCalledTimes(writes);
  });

  it("writes everything again after a write that failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { store, state } = memoryStore();
    vi.mocked(store.update).mockRejectedValueOnce(new Error("database not connected"));
    start([fakeQueue("g1")], store);

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(state.saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(ROUND);
    expect(state.saved.map((s) => s.guildId)).toEqual(["g1"]);
  });

  it("does not wipe what a shutdown saved once it stopped the music", async () => {
    const { store, state } = memoryStore();
    const queues = [fakeQueue("g1")];
    start(queues, store);
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(await saveSessions(client, { store, panels: fakePanels(), queues: () => queues })).toBe(1);
    const writes = vi.mocked(store.update).mock.calls.length;
    await vi.advanceTimersByTimeAsync(4 * ROUND);

    expect(store.update).toHaveBeenCalledTimes(writes);
    expect(state.saved).toEqual([expect.objectContaining({ guildId: "g1" })]);
    expect(state.saved[0].checkpoint).toBeUndefined();
  });

  it("are forgotten when the bot is stopped for good", async () => {
    const { store, state } = memoryStore();
    start([fakeQueue("g1")], store);
    await vi.advanceTimersByTimeAsync(MINUTE);

    await forgetSessions(client, store);
    await vi.advanceTimersByTimeAsync(4 * ROUND);

    expect(state.saved).toEqual([]);
  });

  it("carry how many crashes in a row they came back from, for ten minutes", async () => {
    const { store, state } = memoryStore();
    vi.useFakeTimers();
    const queue = fakeQueue("g1", {}, { crashed: { times: 2, at: Date.now() } });
    keepSessions(client, { store, panels: fakePanels(), queues: () => [queue] });

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(state.saved[0].crashes).toBe(2);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(state.saved[0].crashes).toBe(0);
  });
});

describe("restoreSessions", () => {
  const saved = (guildId: string) => ({ guildId, botId: "bot-1" }) as ResumeSnapshot;

  it("takes the saved sessions once and counts the ones that came back", async () => {
    const { store, state } = memoryStore([saved("g1"), saved("g2"), saved("g3")]);
    const revive = vi.fn(async (_client: unknown, snapshot: ResumeSnapshot) => {
      // Already removed from the store when the first one is revived.
      expect(state.saved).toEqual([]);
      return snapshot.guildId === "g2" ? ("nobodyListening" as const) : ("resumed" as const);
    });

    expect(await restoreSessions(client, { store, revive, staggerMs: 0 })).toBe(2);
    expect(revive.mock.calls.map(([, snapshot]) => snapshot.guildId)).toEqual(["g1", "g2", "g3"]);
    expect(await restoreSessions(client, { store, revive, staggerMs: 0 })).toBe(0);
    expect(revive).toHaveBeenCalledTimes(3);
  });

  it("keeps going when one session fails", async () => {
    const { store } = memoryStore([saved("g1"), saved("g2")]);
    const revive = vi.fn(async (_client: unknown, snapshot: ResumeSnapshot) => {
      if (snapshot.guildId === "g1") throw new Error("voice connection timed out");
      return "resumed" as const;
    });

    expect(await restoreSessions(client, { store, revive, staggerMs: 0 })).toBe(1);
  });

  it("does not keep the others waiting for a voice channel that never connects", async () => {
    const { store } = memoryStore([saved("stuck"), saved("g2")]);
    const back: string[] = [];
    let giveUp = () => {};
    const revive = vi.fn(async (_client: unknown, snapshot: ResumeSnapshot) => {
      if (snapshot.guildId === "stuck") await new Promise<void>((_resolve, reject) => (giveUp = () => reject(new Error("not ready after 30 s"))));
      back.push(snapshot.guildId);
      return "resumed" as const;
    });

    const restoring = restoreSessions(client, { store, revive, staggerMs: 0 });
    await vi.waitFor(() => expect(back).toEqual(["g2"]));
    giveUp();
    expect(await restoring).toBe(1);
  });

  it("resumes nothing when the store cannot be read", async () => {
    const store: ResumeStore = { replace: vi.fn(), update: vi.fn(), take: vi.fn().mockRejectedValue(new Error("timeout")) };
    const revive = vi.fn();

    expect(await restoreSessions(client, { store, revive, staggerMs: 0 })).toBe(0);
    expect(revive).not.toHaveBeenCalled();
  });
});

describe("reviveSession", () => {
  const FLEET_BOT = "222222222222222222";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const savedTrack = (id: string) => ({
    title: `Song ${id}`,
    author: "Artist",
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: "",
    durationSec: 240,
    requestedById: "user-1",
    autoplay: false,
    aiRadio: false
  });

  const snapshot = (over: Partial<ResumeSnapshot> = {}): ResumeSnapshot => ({
    botId: "bot-1",
    guildId: "g1",
    savedAt: new Date(),
    voiceChannelId: "voice-1",
    textChannelId: "text-1",
    panel: { channelId: "text-1", messageId: "panel-1" },
    current: savedTrack("aaaaaaaaaaa"),
    positionMs: 120_000,
    streamMs: 100_000,
    paused: false,
    tracks: [savedTrack("bbbbbbbbbbb")],
    volume: 35,
    repeatMode: 2,
    autoplay: true,
    autoplaySeen: ["seen-1"],
    radio: null,
    audioBitrate: 256,
    filters: ["nightcore"],
    ...over
  });

  /** A voice connection that is ready at once, later (`readyAfterMs`), or never. */
  function fakeConnection(readyAfterMs: number | null) {
    const listeners = new Set<() => void>();
    const connection = {
      state: { status: readyAfterMs === 0 ? "ready" : "signalling" },
      on: (_event: string, fn: () => void) => listeners.add(fn),
      off: (_event: string, fn: () => void) => listeners.delete(fn),
      listeners
    };
    if (readyAfterMs) {
      setTimeout(() => {
        connection.state = { status: "ready" };
        for (const fn of [...listeners]) fn();
      }, readyAfterMs);
    }
    return connection;
  }

  function world(options: { members?: string[]; joinable?: boolean; botIn?: string; readyAfterMs?: number | null; existing?: Record<string, unknown> | null } = {}) {
    const calls: string[] = [];
    const voice: any = {
      id: "voice-1",
      isVoiceBased: () => true,
      joinable: options.joinable ?? true,
      permissionsFor: () => ({ has: () => true }),
      members: people(...(options.members ?? ["user-1"]))
    };
    const text: any = { id: "text-1", isTextBased: () => true, send: vi.fn() };
    const guild: any = {
      id: "g1",
      name: "Server",
      channels: { cache: new Map<string, unknown>([["voice-1", voice], ["text-1", text]]) },
      members: { me: { id: "bot-1", voice: { channelId: options.botIn ?? null } } }
    };
    const queue: any = {
      deleted: false,
      guild,
      metadata: {},
      currentTrack: null,
      tracks: { size: 0 },
      connection: null,
      channel: null,
      repeatMode: 0,
      tasksQueue: {
        acquire: () => ({ getTask: async () => void calls.push("lock") }),
        release: () => void calls.push("unlock")
      },
      setRepeatMode: vi.fn((mode: number) => {
        queue.repeatMode = mode;
      }),
      connect: vi.fn(async () => {
        calls.push("connect");
        queue.connection = fakeConnection(options.readyAfterMs === undefined ? 0 : options.readyAfterMs);
        queue.channel = voice;
      }),
      filters: { ffmpeg: { setFilters: vi.fn(async () => void calls.push("effects")) } },
      addTrack: vi.fn(() => void calls.push("queue")),
      node: {
        play: vi.fn(async () => void calls.push("play")),
        setPaused: vi.fn()
      },
      delete: vi.fn(() => {
        queue.deleted = true;
      }),
      ...(options.existing ?? {})
    };
    const player = {
      getQueue: vi.fn(() => (options.existing ? queue : null)),
      createQueue: vi.fn(async () => queue)
    };
    const bot: any = {
      user: { id: "bot-1" },
      guilds: { cache: new Map([["g1", guild]]) },
      users: { cache: new Map(), fetch: vi.fn(async (id: string) => ({ id })) },
      rest: { delete: vi.fn(async () => undefined) }
    };
    const makeTrack = vi.fn((saved: { url: string }, requestedBy: { id: string }) => ({ url: saved.url, requestedBy, setMetadata: vi.fn() }) as any);
    return { bot, queue, player, calls, makeTrack, deps: { player, makeTrack, voiceTimeoutMs: 40 } };
  }

  it("rejoins, puts the session back and continues the song where its stream was cut", async () => {
    const w = world();

    expect(await reviveSession(w.bot, snapshot(), w.deps)).toBe("resumed");

    expect(w.calls).toEqual(["lock", "connect", "effects", "queue", "play", "unlock"]);
    expect(w.player.createQueue).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" }), expect.objectContaining({ id: "text-1" }), 35);
    const [first, how] = w.queue.node.play.mock.calls[0];
    expect(first.url).toContain("aaaaaaaaaaa");
    // The seek is on the stream's clock (100 s), not the song's (120 s under nightcore).
    expect(how).toEqual({ queue: false, seek: 97_000 });
    expect(w.queue.filters.ffmpeg.setFilters).toHaveBeenCalledWith(["nightcore"]);
    expect(w.queue.addTrack.mock.calls[0][0].map((t: { url: string }) => t.url)).toEqual(["https://www.youtube.com/watch?v=bbbbbbbbbbb"]);
    expect(w.queue.setRepeatMode).toHaveBeenCalledWith(2);
    expect(w.queue.metadata).toMatchObject({ autoplay: true, audioBitrate: 256, resumed: { track: first, fromMs: 117_000, paused: false } });
    expect([...w.queue.metadata.autoplaySeen]).toEqual(["seen-1"]);
    // The "restarting" panel goes; the new session posts its own.
    expect(w.bot.rest.delete).toHaveBeenCalledTimes(1);
  });

  it("puts a Founder's waiting priority song back with its place in the line", async () => {
    const w = world();
    const priority = { ...savedTrack("bbbbbbbbbbb"), priority: true as const };

    expect(await reviveSession(w.bot, snapshot({ tracks: [priority] }), w.deps)).toBe("resumed");

    const [restored] = w.queue.addTrack.mock.calls[0][0];
    expect(restored.setMetadata).toHaveBeenCalledWith({ priority: true });
  });

  it("keeps what somebody picked of autoplay's songs apart from its own picks", async () => {
    const w = world();
    const makeTrack = (saved: { url: string }) => {
      const made: any = { url: saved.url, metadata: null };
      made.setMetadata = (metadata: unknown) => (made.metadata = metadata);
      return made;
    };
    const voted = { ...savedTrack("bbbbbbbbbbb"), autoplay: true, chosen: true as const };
    const lined = { ...savedTrack("ccccccccccc"), autoplay: true };

    expect(await reviveSession(w.bot, snapshot({ tracks: [voted, lined] }), { ...w.deps, makeTrack })).toBe("resumed");

    expect(w.queue.addTrack.mock.calls[0][0].map(isUnchosenPick)).toEqual([false, true]);
  });

  it("leaves the pause to the moment the song starts, when there is audio to pause", async () => {
    const w = world();

    expect(await reviveSession(w.bot, snapshot({ paused: true }), w.deps)).toBe("resumed");

    expect(w.queue.metadata.resumed.paused).toBe(true);
    expect(w.queue.node.setPaused).not.toHaveBeenCalled();
  });

  it("starts the next song as a new play when the cut one was ending", async () => {
    const w = world();

    expect(await reviveSession(w.bot, snapshot({ positionMs: 238_000, streamMs: 238_000, repeatMode: 0 }), w.deps)).toBe("resumed");

    const [first, how] = w.queue.node.play.mock.calls[0];
    expect(first.url).toContain("bbbbbbbbbbb");
    expect(how).toEqual({ queue: false, seek: 0 });
    expect(w.queue.metadata.resumed).toBeUndefined();
    expect(w.queue.addTrack).not.toHaveBeenCalled();
  });

  it("counts the crash it comes back from, and gives up on a session that keeps crashing", async () => {
    const back = world();
    expect(await reviveSession(back.bot, snapshot({ checkpoint: true, crashes: 1 }), back.deps)).toBe("resumed");
    expect(back.queue.metadata.crashed).toEqual({ times: 2, at: expect.any(Number) });

    const again = world();
    expect(await reviveSession(again.bot, snapshot({ checkpoint: true, crashes: 2 }), again.deps)).toBe("keepsCrashing");
    expect(again.player.createQueue).not.toHaveBeenCalled();

    // A deploy is not a crash.
    const deploy = world();
    expect(await reviveSession(deploy.bot, snapshot({ crashes: 2 }), deploy.deps)).toBe("resumed");
    expect(deploy.queue.metadata.crashed).toBeUndefined();
  });

  it("waits for the voice connection before playing", async () => {
    const w = world({ readyAfterMs: 10 });

    expect(await reviveSession(w.bot, snapshot(), w.deps)).toBe("resumed");

    expect(w.calls).toEqual(["lock", "connect", "effects", "queue", "play", "unlock"]);
    expect(w.queue.connection.listeners.size).toBe(0);
  });

  it("gives up, leaving no silent bot in the channel, when voice never connects", async () => {
    const w = world({ readyAfterMs: null });

    await expect(reviveSession(w.bot, snapshot(), w.deps)).rejects.toThrow(/voice/i);

    expect(w.queue.node.play).not.toHaveBeenCalled();
    expect(w.queue.delete).toHaveBeenCalledTimes(1);
    expect(w.calls.at(-1)).toBe("unlock");
    expect(w.queue.connection.listeners.size).toBe(0);
  });

  it("stays ended when nobody is listening or the bot cannot get in", async () => {
    const empty = world({ members: ["bot-9"] });
    expect(await reviveSession(empty.bot, snapshot(), empty.deps)).toBe("nobodyListening");
    expect(empty.player.createQueue).not.toHaveBeenCalled();
    expect(empty.bot.rest.delete).toHaveBeenCalledTimes(1);

    const full = world({ joinable: false });
    expect(await reviveSession(full.bot, snapshot(), full.deps)).toBe("cannotJoin");
    expect(full.player.createQueue).not.toHaveBeenCalled();

    // Full because Discord still counts the bot that crashed.
    const itself = world({ joinable: false, botIn: "voice-1" });
    expect(await reviveSession(itself.bot, snapshot({ checkpoint: true }), itself.deps)).toBe("resumed");
  });

  it("leaves the channel to another bot of the fleet that got there first", async () => {
    vi.stubEnv("FLEET_APPLICATION_IDS", `2:${FLEET_BOT}`);
    const w = world({ members: ["user-1", FLEET_BOT] });

    expect(await reviveSession(w.bot, snapshot(), w.deps)).toBe("busy");
    expect(w.player.createQueue).not.toHaveBeenCalled();
  });

  it("leaves a session someone started in the meantime alone", async () => {
    const before = world({ existing: { currentTrack: { url: "x" } } });
    expect(await reviveSession(before.bot, snapshot(), before.deps)).toBe("busy");
    expect(before.player.createQueue).not.toHaveBeenCalled();

    // The /play landed between the check and the queue lock.
    const during = world();
    during.player.createQueue.mockImplementation(async () => {
      during.queue.tracks = { size: 1 };
      return during.queue;
    });
    expect(await reviveSession(during.bot, snapshot(), during.deps)).toBe("busy");
    expect(during.queue.node.play).not.toHaveBeenCalled();
    expect(during.queue.delete).not.toHaveBeenCalled();
    expect(during.calls).toEqual(["lock", "unlock"]);
  });

  it("does not take down a queue that was already there when it fails", async () => {
    const w = world({ existing: {} });
    w.queue.node.play.mockRejectedValue(new Error("no stream"));

    await expect(reviveSession(w.bot, snapshot(), w.deps)).rejects.toThrow("no stream");

    expect(w.queue.delete).not.toHaveBeenCalled();
    expect(w.calls.at(-1)).toBe("unlock");
  });
});
