import { afterEach, describe, expect, it, vi } from "vitest";

// A server that played once and never again gets ONE "come back" card 2-4
// days after its first song (prod 12-07: 0 of 10 new servers played on a
// second day). Never twice, never to a server that came back by itself.

vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/gaMeasurement", async (original) => ({ ...(await original<object>()), sendGaEvents: vi.fn(async () => undefined) }));

import en from "../../locales/en.json";
import { BotEvent } from "../../models/BotEvent";
import { GuildAcquisition } from "../../models/GuildAcquisition";
import { PlayHistory } from "../../models/PlayHistory";
import { DatabaseService } from "../../services/database";
import { buildReturnNudge, sweepReturnNudges } from "../../services/growth/activation";
import { GuildSettingsService } from "../../services/guildSettings";
import {
  FIRST_SESSION_MS,
  RETURN_NUDGE_MAX_AGE_MS,
  RETURN_NUDGE_MIN_AGE_MS,
  returnNudgeEligible,
  returnNudgeWindow
} from "../../services/growth/logic";
import { sendGaEvents } from "../../shared/gaMeasurement";
import { clipUrl } from "../../shared/clips";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const HOUR = 3_600_000;
const firstPlayedHoursAgo = (hours: number, extra: Record<string, unknown> = {}) => ({ firstPlayAt: new Date(NOW - hours * HOUR), ...extra });

afterEach(() => vi.restoreAllMocks());

describe("return nudge: who gets it", () => {
  it("targets servers whose first song was 2-4 days ago", () => {
    expect(RETURN_NUDGE_MIN_AGE_MS).toBe(48 * HOUR);
    expect(RETURN_NUDGE_MAX_AGE_MS).toBe(96 * HOUR);
    const { firstPlayAfter, firstPlayBefore } = returnNudgeWindow(NOW);
    expect(firstPlayAfter.getTime()).toBe(NOW - 96 * HOUR);
    expect(firstPlayBefore.getTime()).toBe(NOW - 48 * HOUR);
  });

  it("nudges a server that played only in its first session, inside the window", () => {
    const row = firstPlayedHoursAgo(60);
    const sameSession = new Date(row.firstPlayAt.getTime() + FIRST_SESSION_MS - 1000);
    expect(returnNudgeEligible(row, sameSession, NOW)).toBe(true);
    expect(returnNudgeEligible(firstPlayedHoursAgo(47), null, NOW)).toBe(false);
    expect(returnNudgeEligible(firstPlayedHoursAgo(97), null, NOW)).toBe(false);
  });

  it("leaves alone a server that came back by itself", () => {
    const row = firstPlayedHoursAgo(60);
    expect(returnNudgeEligible(row, new Date(row.firstPlayAt.getTime() + FIRST_SESSION_MS + 1000), NOW)).toBe(false);
  });

  it("leaves alone a server that added Bypass again after its first session (it just got the welcome card)", () => {
    const row = firstPlayedHoursAgo(60);
    const rejoined = { ...row, joinedAt: new Date(row.firstPlayAt.getTime() + FIRST_SESSION_MS + 1000) };
    expect(returnNudgeEligible(rejoined, null, NOW)).toBe(false);
    const joinedThenPlayed = { ...row, joinedAt: new Date(row.firstPlayAt.getTime() - 60_000) };
    expect(returnNudgeEligible(joinedThenPlayed, null, NOW)).toBe(true);
  });

  it("skips servers that never played, left, predate tracking or were already nudged", () => {
    expect(returnNudgeEligible({}, null, NOW)).toBe(false);
    expect(returnNudgeEligible(firstPlayedHoursAgo(60, { leftAt: new Date(NOW - HOUR) }), null, NOW)).toBe(false);
    expect(returnNudgeEligible(firstPlayedHoursAgo(60, { backfilled: true }), null, NOW)).toBe(false);
    expect(returnNudgeEligible(firstPlayedHoursAgo(60, { returnNudgeAt: new Date(NOW - HOUR) }), null, NOW)).toBe(false);
  });
});

describe("buildReturnNudge", () => {
  const card = (song: string | null) => {
    const json = buildReturnNudge(song, false).toJSON() as any;
    return {
      text: json.components.filter((c: any) => c.type === 10).map((c: any) => c.content).join("\n"),
      buttons: json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components)
    };
  };

  it("names the last song played there and how to start again", () => {
    const { text } = card("Daft Punk - One More Time");
    expect(text).toContain(en.growth.returning.title);
    expect(text).toContain("Daft Punk - One More Time");
    expect(text).toMatch(/\/play/);
    expect(text).toMatch(/\/radio/);
    expect(text).toMatch(/\/guess start/);
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it("keeps a song title from breaking the card's formatting", () => {
    expect(card("**loud** _title_").text).toContain("\\*\\*loud\\*\\* \\_title\\_");
    expect(card("x".repeat(300)).text).not.toContain("x".repeat(101));
  });

  it("still reads without a song", () => {
    const { text } = card(null);
    expect(text).toContain(en.growth.returning.title);
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it("shows the guess game clip when it may, and offers the command list and support", () => {
    const withClip = JSON.stringify(buildReturnNudge("a", true).toJSON());
    expect(withClip).toContain(clipUrl("guess"));
    expect(card("a").buttons.map((b: any) => b.custom_id ?? "link")).toEqual(["radio:station:return", "help:open", "link"]);
  });
});

describe("sweepReturnNudges", () => {
  function setup(
    rows: Record<string, unknown>[],
    lastPlays: Record<string, { playedAt: Date; title: string }[]>,
    lastEvents: Record<string, { ts: Date }[]> = {}
  ) {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(true);
    // The card's language comes from the server settings: defaults, no database.
    vi.spyOn(GuildSettingsService.getInstance(), "getSettings").mockImplementation(async (id) => GuildSettingsService.getInstance().getDefaultSettings(id));
    // Every row in the window is read: a cap on rows would let servers that need no card hide those that do.
    const find = vi.spyOn(GuildAcquisition, "find").mockReturnValue({ lean: async () => rows } as any);
    vi.spyOn(PlayHistory, "find").mockImplementation(((filter: { guildId: string; autoplay?: boolean }) => ({
      sort: () => ({ limit: () => ({ lean: async () => (lastPlays[filter.guildId] ?? []).slice(0, 1) }) })
    })) as any);
    const events = vi.spyOn(BotEvent, "find").mockImplementation(((filter: { guildId: string }) => ({
      sort: () => ({ limit: () => ({ lean: async () => (lastEvents[filter.guildId] ?? []).slice(0, 1) }) })
    })) as any);
    const claim = vi.spyOn(GuildAcquisition, "updateOne").mockResolvedValue({ modifiedCount: 1 } as any);
    const sent: unknown[] = [];
    const channel = {
      name: "general",
      type: 0,
      permissionsFor: () => ({ has: () => true }),
      send: vi.fn(async (payload: unknown) => sent.push(payload))
    };
    const guild = (id: string) => ({
      id,
      name: `Server ${id}`,
      preferredLocale: "en-US",
      members: { me: {} },
      systemChannel: channel,
      channels: { cache: { filter: () => ({ sort: () => [] }) } }
    });
    const client = { guilds: { cache: new Map(rows.map((r) => [r.guildId as string, guild(r.guildId as string)])) } };
    return { find, events, claim, channel, sent, client: client as any };
  }

  it("posts once in a server that played only on its first day, naming its last requested song", async () => {
    const first = new Date(NOW - 60 * HOUR);
    const { claim, channel, client } = setup([{ guildId: "g1", ref: "topgg", joinedAt: first, firstPlayAt: first }], {
      g1: [{ playedAt: new Date(first.getTime() + 10 * 60_000), title: "One More Time" }]
    });

    expect(await sweepReturnNudges(client, NOW)).toBe(1);

    expect(claim).toHaveBeenCalledWith(
      { guildId: "g1", returnNudgeAt: { $exists: false } },
      { $set: { returnNudgeAt: new Date(NOW) } }
    );
    expect(channel.send).toHaveBeenCalledOnce();
    expect(JSON.stringify(channel.send.mock.calls[0][0])).toContain("One More Time");
    expect(sendGaEvents).toHaveBeenCalledWith(expect.anything(), [{ name: "return_nudge", params: { source: "topgg" } }]);
  });

  it("does not post in a server that played again after its first session", async () => {
    const first = new Date(NOW - 60 * HOUR);
    const { claim, channel, client } = setup([{ guildId: "g2", ref: "direct", joinedAt: first, firstPlayAt: first }], {
      g2: [{ playedAt: new Date(NOW - 2 * HOUR), title: "Again" }]
    });

    expect(await sweepReturnNudges(client, NOW)).toBe(0);
    expect(claim).not.toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("does not post in a server that came back for something other than a song (a guess game, a command)", async () => {
    const first = new Date(NOW - 60 * HOUR);
    const { events, channel, client } = setup([{ guildId: "g4", ref: "direct", joinedAt: first, firstPlayAt: first }], {
      g4: [{ playedAt: new Date(first.getTime() + 10 * 60_000), title: "One More Time" }]
    }, {
      g4: [{ ts: new Date(NOW - 3 * HOUR) }]
    });

    expect(await sweepReturnNudges(client, NOW)).toBe(0);
    expect(channel.send).not.toHaveBeenCalled();
    expect(events).toHaveBeenCalledWith({ guildId: "g4", kind: { $in: ["command", "game"] } }, expect.anything());
  });

  it("is not held up by servers that need no card, and posts at most 20 cards a sweep", async () => {
    const first = new Date(NOW - 60 * HOUR);
    const cameBack = Array.from({ length: 25 }, (_, i) => ({ guildId: `back${i}`, ref: "direct", joinedAt: first, firstPlayAt: first }));
    const quiet = Array.from({ length: 25 }, (_, i) => ({ guildId: `quiet${i}`, ref: "direct", joinedAt: first, firstPlayAt: first }));
    const plays = Object.fromEntries(cameBack.map((r) => [r.guildId, [{ playedAt: new Date(NOW - HOUR), title: "x" }]]));
    const { channel, client } = setup([...cameBack, ...quiet], plays);

    expect(await sweepReturnNudges(client, NOW)).toBe(20);
    expect(channel.send).toHaveBeenCalledTimes(20);
  });

  it("does not post when another process claimed the server first", async () => {
    const first = new Date(NOW - 60 * HOUR);
    const { claim, channel, client } = setup([{ guildId: "g3", ref: "direct", joinedAt: first, firstPlayAt: first }], {});
    claim.mockResolvedValue({ modifiedCount: 0 } as any);

    expect(await sweepReturnNudges(client, NOW)).toBe(0);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("asks only for servers inside the window that are still here and not nudged", async () => {
    const { find, client } = setup([], {});
    await sweepReturnNudges(client, NOW);
    const { firstPlayAfter, firstPlayBefore } = returnNudgeWindow(NOW);
    expect(find).toHaveBeenCalledWith({
      firstPlayAt: { $gte: firstPlayAfter, $lte: firstPlayBefore },
      leftAt: { $exists: false },
      returnNudgeAt: { $exists: false },
      backfilled: { $ne: true }
    });
  });
});
