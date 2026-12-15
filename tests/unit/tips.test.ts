import { PermissionFlagsBits } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

// The share nudge reads Redis, settings and the locale itself; tips get them injected.
const nudgeRedis = vi.hoisted(() => ({ set: vi.fn(async () => "OK") }));
vi.mock("../../shared/services/redis", () => ({ getRedis: () => nudgeRedis }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ announceNowPlaying: true }) }) }
}));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en" }));
import en from "../../locales/en.json";
import { NUDGE_MIN_TRACKS } from "../../services/growth/logic";
import {
  claimSessionPost,
  endSession,
  hasSessionPost,
  maybeShareNudge,
  writableChannel
} from "../../services/growth/nudge";
import { noteSessionStart, takeSession } from "../../services/session/log";
import { buildTip, handleTipsComponent, maybeTip, type TipDeps } from "../../services/tips/tips";
import { clipUrl } from "../../shared/clips";
import type { BotEvent } from "../../shared/types";

/** Redis stand-in with real SET NX / EX semantics for the calls tips make. */
function fakeRedis() {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Record<string, string>>();
  const ttl = new Map<string, number>();
  return {
    strings,
    hashes,
    ttl,
    async set(key: string, value: string, ...args: (string | number)[]) {
      if (args.includes("NX") && strings.has(key)) return null;
      strings.set(key, value);
      const ex = args.indexOf("EX");
      if (ex >= 0) ttl.set(key, Number(args[ex + 1]));
      return "OK";
    },
    async hgetall(key: string) {
      return hashes.get(key) ?? {};
    },
    async hincrby(key: string, field: string, by: number) {
      const h = hashes.get(key) ?? {};
      h[field] = String(Number(h[field] ?? 0) + by);
      hashes.set(key, h);
      return Number(h[field]);
    },
    async hset(key: string, field: string, value: string | number) {
      hashes.set(key, { ...(hashes.get(key) ?? {}), [field]: String(value) });
      return 1;
    },
    async getdel(key: string) {
      const v = strings.get(key) ?? null;
      strings.delete(key);
      return v;
    },
    async del(key: string) {
      return strings.delete(key) ? 1 : 0;
    }
  };
}

let seq = 0;

/** One more song started in the server's session (the session log counts them for the tips). */
function playSong(guildId: string) {
  noteSessionStart(guildId, { title: `Song ${++seq}`, author: "Artist", url: `https://youtu.be/${seq}`, durationMS: 200_000 });
}
function setup(opts: { settings?: Record<string, unknown>; channel?: boolean; guessGame?: boolean; tracks?: number } = {}) {
  const guildId = `g${++seq}`;
  const queue = { guild: { id: guildId, name: "Test", memberCount: 9 }, metadata: { guessGame: opts.guessGame ?? false } } as any;
  const sent: any[] = [];
  const channel = { send: vi.fn(async (payload: any) => (sent.push(payload), { delete: vi.fn(async () => undefined) })) };
  const events: BotEvent[] = [];
  const redis = fakeRedis();
  const deps: Partial<TipDeps> = {
    redis,
    settings: async () => ({ announceNowPlaying: true, ...(opts.settings ?? {}) }) as any,
    now: () => Date.parse("2026-12-06T12:00:00Z"),
    channel: () => (opts.channel === false ? null : (channel as any)),
    record: (e) => events.push(e),
    locale: async () => "en"
  };
  for (let i = 0; i < (opts.tracks ?? 3); i++) playSong(guildId);
  return { guildId, queue, sent, channel, events, redis, deps };
}

afterEach(() => vi.useRealTimers());

describe("maybeTip", () => {
  it("posts once at song 3 and records tip_shown, the pending key and the count", async () => {
    const t = setup();
    expect(await maybeTip(t.queue, t.deps)).toBe(true);
    expect(t.channel.send).toHaveBeenCalledTimes(1);
    expect(t.sent[0].allowedMentions).toEqual({ parse: [] });
    expect(t.events).toEqual([expect.objectContaining({ kind: "guild", event: "tip_shown", feature: "lyrics", guildId: t.guildId })]);
    expect(t.redis.strings.has(`tips:pending:${t.guildId}:lyrics`)).toBe(true);
    expect(t.redis.ttl.get(`tips:pending:${t.guildId}:lyrics`)).toBe(7 * 86400);
    expect(t.redis.ttl.get(`tips:cooldown:${t.guildId}`)).toBe(3 * 86400);
    expect(t.redis.hashes.get(`tips:count:${t.guildId}`)).toEqual({ lyrics: "1" });
    expect(hasSessionPost(t.guildId)).toBe(true);
  });

  it("pitches party votes when two members picked the session's songs", async () => {
    const t = setup();
    t.queue.currentTrack = { requestedBy: { id: "u1", bot: false } };
    t.queue.history = { tracks: { toArray: () => [{ requestedBy: { id: "u2", bot: false } }, { requestedBy: { id: "u1", bot: false } }] } };
    expect(await maybeTip(t.queue, t.deps)).toBe(true);
    expect(t.events).toEqual([expect.objectContaining({ event: "tip_shown", feature: "party" })]);
  });

  it("keeps the usual tip when one member picked every song", async () => {
    const t = setup();
    t.queue.currentTrack = { requestedBy: { id: "u1", bot: false } };
    t.queue.history = { tracks: { toArray: () => [{ requestedBy: { id: "u1", bot: false } }] } };
    expect(await maybeTip(t.queue, t.deps)).toBe(true);
    expect(t.events).toEqual([expect.objectContaining({ event: "tip_shown", feature: "lyrics" })]);
  });

  it("does nothing on songs 2 and 4", async () => {
    const t2 = setup({ tracks: 2 });
    expect(await maybeTip(t2.queue, t2.deps)).toBe(false);
    const t4 = setup({ tracks: 4 });
    expect(await maybeTip(t4.queue, t4.deps)).toBe(false);
    expect(t4.channel.send).not.toHaveBeenCalled();
  });

  it("sends once when two instances try at the same time", async () => {
    const t = setup();
    const other = { ...t.deps };
    const results = await Promise.all([maybeTip(t.queue, t.deps), maybeTip(t.queue, other)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(t.channel.send).toHaveBeenCalledTimes(1);
  });

  it("keeps the cooldown when it cannot post in the channel", async () => {
    const t = setup({ channel: false });
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
    expect(t.redis.strings.has(`tips:cooldown:${t.guildId}`)).toBe(false);
  });

  it("respects announceNowPlaying off, tips off and guess games", async () => {
    for (const t of [setup({ settings: { announceNowPlaying: false } }), setup({ settings: { tips: false } }), setup({ guessGame: true })]) {
      expect(await maybeTip(t.queue, t.deps)).toBe(false);
      expect(t.channel.send).not.toHaveBeenCalled();
    }
  });

  it("skips features the server used lately and stops when none is left", async () => {
    const t = setup();
    const now = t.deps.now!();
    t.redis.hashes.set(`features:${t.guildId}`, { lyrics: String(now), radio: String(now), guess: String(now), panel: String(now) });
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
    const t2 = setup();
    t2.redis.hashes.set(`features:${t2.guildId}`, { lyrics: String(now) });
    expect(await maybeTip(t2.queue, t2.deps)).toBe(true);
    expect(t2.events[0]).toMatchObject({ feature: "radio" });
  });

  it("gives the slot and the session post back when Discord refuses the tip", async () => {
    const t = setup();
    t.channel.send.mockRejectedValueOnce(Object.assign(new Error("Missing Permissions"), { code: 50013 }));
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
    expect(t.redis.strings.has(`tips:cooldown:${t.guildId}`)).toBe(false);
    expect(hasSessionPost(t.guildId)).toBe(false);
    expect(t.events).toEqual([]);
  });

  it("drops a tip whose session ended while it was being prepared", async () => {
    const t = setup();
    const settings = t.deps.settings!;
    t.deps.settings = async (id) => {
      // /stop or a disconnect lands while settings load: the panel takes the session.
      takeSession(id);
      endSession(id);
      return settings(id);
    };
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
    expect(t.channel.send).not.toHaveBeenCalled();
    expect(hasSessionPost(t.guildId)).toBe(false);
    expect(t.redis.strings.has(`tips:cooldown:${t.guildId}`)).toBe(false);
  });

  it("drops a tip for a queue deleted meanwhile", async () => {
    const t = setup();
    t.queue.deleted = true;
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
    expect(t.channel.send).not.toHaveBeenCalled();
  });

  it("deletes the tip after 10 minutes", async () => {
    vi.useFakeTimers();
    const t = setup();
    await maybeTip(t.queue, t.deps);
    const message = await t.channel.send.mock.results[0].value;
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(message.delete).toHaveBeenCalled();
  });
});

describe("one extra post per session", () => {
  it("claims once until the session ends", () => {
    const id = `s${++seq}`;
    expect(claimSessionPost(id)).toBe(true);
    expect(claimSessionPost(id)).toBe(false);
    endSession(id);
    expect(hasSessionPost(id)).toBe(false);
    expect(claimSessionPost(id)).toBe(true);
    endSession(id);
  });

  it("a tip blocks a second tip in the same session", async () => {
    const t = setup();
    await maybeTip(t.queue, t.deps);
    await t.redis.getdel(`tips:cooldown:${t.guildId}`);
    expect(await maybeTip(t.queue, t.deps)).toBe(false);
  });
});

describe("tip and share nudge", () => {
  /** A queue whose text channel the share nudge can post in. */
  function nudgeQueue(guildId: string) {
    const channel = { send: vi.fn(async () => ({ delete: vi.fn(async () => undefined) })), permissionsFor: () => ({ has: () => true }) };
    const queue = { guild: { id: guildId, name: "Test", memberCount: 9, members: { me: {} } }, metadata: { channel } } as any;
    return { queue, channel };
  }

  const text = (payload: any) => JSON.stringify(payload.components[0].toJSON());

  it("the share nudge posts after a long session without a tip", async () => {
    const id = `n${++seq}`;
    const { queue, channel } = nudgeQueue(id);
    await maybeShareNudge(queue, { tracksPlayed: NUDGE_MIN_TRACKS, asked: false });
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(text(channel.send.mock.calls[0][0])).toContain("/feedback");
  });

  it("does not ask for feedback again when the ended card just asked how it sounded", async () => {
    const id = `n${++seq}`;
    const { queue, channel } = nudgeQueue(id);
    await maybeShareNudge(queue, { tracksPlayed: NUDGE_MIN_TRACKS, asked: true });
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(text(channel.send.mock.calls[0][0])).not.toContain("/feedback");
  });

  it("stays quiet after a short session", async () => {
    const id = `n${++seq}`;
    const { queue, channel } = nudgeQueue(id);
    await maybeShareNudge(queue, { tracksPlayed: NUDGE_MIN_TRACKS - 1, asked: false });
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("after a tip, the share nudge posts nothing that session", async () => {
    const t = setup();
    expect(await maybeTip(t.queue, t.deps)).toBe(true);
    const { queue, channel } = nudgeQueue(t.guildId);
    await maybeShareNudge(queue, { tracksPlayed: NUDGE_MIN_TRACKS, asked: false });
    expect(channel.send).not.toHaveBeenCalled();
    // The session ended with the nudge's turn: the next one starts clean.
    expect(hasSessionPost(t.guildId)).toBe(false);
  });
});

describe("writableChannel", () => {
  const queueWith = (granted: bigint[]) =>
    ({
      guild: { members: { me: {} } },
      metadata: { channel: { send: () => undefined, permissionsFor: () => ({ has: (need: bigint[]) => need.every((p) => granted.includes(p)) }) } }
    }) as any;

  it("asks for Embed Links when the post carries media", () => {
    const base = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
    expect(writableChannel(queueWith(base))).not.toBeNull();
    expect(writableChannel(queueWith(base), [PermissionFlagsBits.EmbedLinks])).toBeNull();
    expect(writableChannel(queueWith([...base, PermissionFlagsBits.EmbedLinks]), [PermissionFlagsBits.EmbedLinks])).not.toBeNull();
  });
});

describe("tip card", () => {
  it("shows the clip, the feature line and the off button", () => {
    const json = buildTip("lyrics").toJSON() as any;
    const gallery = json.components.find((c: any) => c.type === 12);
    expect(gallery.items[0].media.url).toBe(clipUrl("lyrics"));
    const rows = json.components.filter((c: any) => c.type === 1);
    for (const row of rows) expect(row.components.length).toBeLessThanOrEqual(5);
    const off = rows.flatMap((r: any) => r.components).find((b: any) => b.custom_id === "tips:off");
    expect(off.label).toBe(en.tips.off);
    expect(JSON.stringify(json)).toContain(en.tips.title);
    expect((buildTip("radio", false).toJSON() as any).components.some((c: any) => c.type === 12)).toBe(false);
  });

  it("has copy for every feature", () => {
    for (const f of ["lyrics", "radio", "guess", "panel", "party"] as const) expect((en.tips.body as any)[f]).toBeTypeOf("string");
  });

  it("posts the party tip without a clip", () => {
    const json = buildTip("party").toJSON() as any;
    expect(json.components.some((c: any) => c.type === 12)).toBe(false);
    expect(JSON.stringify(json)).toContain(en.tips.body.party.split("{command}")[0]);
  });
});

describe("tips:off", () => {
  const interaction = (canManage: boolean) => ({
    guildId: "g-off",
    isButton: () => true,
    memberPermissions: { has: (p: bigint) => canManage && p === PermissionFlagsBits.ManageGuild },
    reply: vi.fn(async () => undefined)
  });

  it("refuses members without Manage Server", async () => {
    const i = interaction(false);
    const update = vi.fn();
    await handleTipsComponent(i as any, ["off"], { updateSettings: update });
    expect(update).not.toHaveBeenCalled();
    expect((i.reply.mock.calls[0] as any)[0].content).toContain(en.tips.offNoPermission);
  });

  it("turns tips off for managers", async () => {
    const i = interaction(true);
    const update = vi.fn(async () => ({}));
    await handleTipsComponent(i as any, ["off"], { updateSettings: update });
    expect(update).toHaveBeenCalledWith("g-off", { tips: false });
    expect((i.reply.mock.calls[0] as any)[0].content).toContain(en.tips.offDone.split("{command}")[0]);
  });
});
