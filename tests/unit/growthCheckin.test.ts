import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Day-3 check-in: a server that added Bypass 2-4 days ago and played at
// least once gets ONE "Quick question: what would you add or change?" card
// (👍 / 👎 / Suggest something), from the primary, in the channel the other
// one-time cards use. Never within 24 h of an activation or return nudge,
// never where the server turned extra posts off.

const { submitted, keys, ttls, scheduled } = vi.hoisted(() => ({
  submitted: [] as any[],
  keys: new Map<string, string>(),
  /** Seconds left on a key (redis TTL; -2 = no such key). */
  ttls: new Map<string, number>(),
  scheduled: [] as { message: unknown; ttlMs: number }[]
}));

vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/gaMeasurement", async (original) => ({ ...(await original<object>()), sendGaEvents: vi.fn(async () => undefined) }));
vi.mock("../../shared/services/redis", () => ({
  getRedis: () => ({
    set: async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes("NX") && keys.has(key)) return null;
      keys.set(key, value);
      const ex = args.indexOf("EX");
      if (ex >= 0) ttls.set(key, Number(args[ex + 1]));
      return "OK";
    },
    ttl: async (key: string) => ttls.get(key) ?? -2
  })
}));
vi.mock("../../services/expiringPosts", () => ({
  scheduleDelete: async (message: unknown, ttlMs: number) => void scheduled.push({ message, ttlMs })
}));
vi.mock("../../services/feedback/submit", async (original) => ({
  ...(await original<object>()),
  submitFeedback: async (record: unknown) => void submitted.push(record)
}));

import en from "../../locales/en.json";
import { GuildAcquisition } from "../../models/GuildAcquisition";
import { DatabaseService } from "../../services/database";
import { sweepCheckins } from "../../services/growth/activation";
import { buildCheckinCard } from "../../services/growth/checkin";
import { GuildSettingsService } from "../../services/guildSettings";
import {
  CHECKIN_MAX_AGE_MS,
  CHECKIN_MIN_AGE_MS,
  CHECKIN_NUDGE_GAP_MS,
  CHECKIN_POST_TTL_MS,
  checkinEligible,
  checkinRecentKey,
  checkinWindow,
  FEEDBACK_ASK_GAP_S,
  SESSION_ASK_COOLDOWN_S,
  sessionAskedRecently,
  sessionAskKey
} from "../../services/growth/logic";
import { TelemetryService } from "../../services/telemetry";
import { sendGaEvents } from "../../shared/gaMeasurement";
import { getComponentHandler } from "../../structs/componentRouter";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const HOUR = 3_600_000;
const joinedHoursAgo = (hours: number, extra: Record<string, unknown> = {}) => ({
  joinedAt: new Date(NOW - hours * HOUR),
  firstPlayAt: new Date(NOW - (hours - 1) * HOUR),
  ...extra
});

beforeEach(() => {
  submitted.length = 0;
  keys.clear();
  ttls.clear();
  scheduled.length = 0;
  vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("day-3 check-in: who gets it", () => {
  it("targets servers that joined 2-4 days ago", () => {
    expect(CHECKIN_MIN_AGE_MS).toBe(48 * HOUR);
    expect(CHECKIN_MAX_AGE_MS).toBe(96 * HOUR);
    expect(CHECKIN_NUDGE_GAP_MS).toBe(24 * HOUR);
    const { joinedAfter, joinedBefore } = checkinWindow(NOW);
    expect(joinedAfter.getTime()).toBe(NOW - 96 * HOUR);
    expect(joinedBefore.getTime()).toBe(NOW - 48 * HOUR);
  });

  it("asks servers that played at least once, inside the window", () => {
    expect(checkinEligible(joinedHoursAgo(60), NOW)).toBe(true);
    expect(checkinEligible(joinedHoursAgo(47), NOW)).toBe(false);
    expect(checkinEligible(joinedHoursAgo(97), NOW)).toBe(false);
    expect(checkinEligible({ joinedAt: new Date(NOW - 60 * HOUR) }, NOW)).toBe(false);
  });

  it("never asks twice, nor servers that left or predate tracking", () => {
    expect(checkinEligible(joinedHoursAgo(60, { checkinAt: new Date(NOW - 10 * HOUR) }), NOW)).toBe(false);
    expect(checkinEligible(joinedHoursAgo(60, { leftAt: new Date(NOW - HOUR) }), NOW)).toBe(false);
    expect(checkinEligible(joinedHoursAgo(60, { backfilled: true }), NOW)).toBe(false);
  });

  it("knows from the ended card's weekly slot whether it asked within the last day", () => {
    expect(FEEDBACK_ASK_GAP_S).toBe(86_400);
    expect(sessionAskedRecently(SESSION_ASK_COOLDOWN_S - 60)).toBe(true);
    expect(sessionAskedRecently(SESSION_ASK_COOLDOWN_S - FEEDBACK_ASK_GAP_S - 60)).toBe(false);
    expect(sessionAskedRecently(-2)).toBe(false);
  });

  it("waits a day after an activation or return nudge", () => {
    expect(checkinEligible(joinedHoursAgo(60, { returnNudgeAt: new Date(NOW - 23 * HOUR) }), NOW)).toBe(false);
    expect(checkinEligible(joinedHoursAgo(60, { activationNudgeAt: new Date(NOW - 2 * HOUR) }), NOW)).toBe(false);
    expect(checkinEligible(joinedHoursAgo(60, { returnNudgeAt: new Date(NOW - 25 * HOUR) }), NOW)).toBe(true);
  });
});

describe("buildCheckinCard", () => {
  it("asks the question with 👍, 👎 and Suggest something, and names the weekly post once", () => {
    const json = buildCheckinCard().toJSON() as any;
    const text = json.components.filter((c: any) => c.type === 10).map((c: any) => c.content).join("\n");
    const buttons = json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);
    expect(text).toContain(en.checkin.title);
    expect(text).toContain(en.checkin.body);
    expect(text).toMatch(/\/settings weeklycharts/);
    expect(text).not.toMatch(/\{\w+\}/);
    expect(buttons.map((b: any) => b.custom_id)).toEqual(["checkin:up", "checkin:down", "checkin:suggest"]);
    expect(buttons[2].label).toBe(en.checkin.suggestButton);
  });
});

describe("sweepCheckins", () => {
  function setup(rows: Record<string, unknown>[], settings: Record<string, unknown> = {}) {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(true);
    vi.spyOn(GuildSettingsService.getInstance(), "getSettings").mockImplementation(async (id) => ({
      ...GuildSettingsService.getInstance().getDefaultSettings(id),
      ...settings
    }));
    const find = vi.spyOn(GuildAcquisition, "find").mockReturnValue({ lean: async () => rows } as any);
    const claim = vi.spyOn(GuildAcquisition, "updateOne").mockResolvedValue({ modifiedCount: 1 } as any);
    const channel = {
      name: "general",
      type: 0,
      permissionsFor: () => ({ has: () => true }),
      send: vi.fn(async () => ({}))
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
    return { find, claim, channel, client: client as any };
  }

  it("posts once, claims it, and counts the ask", async () => {
    const { find, claim, channel, client } = setup([{ guildId: "g1", ref: "topgg", ...joinedHoursAgo(60) }]);

    expect(await sweepCheckins(client, NOW)).toBe(1);

    const { joinedAfter, joinedBefore } = checkinWindow(NOW);
    expect(find).toHaveBeenCalledWith({
      joinedAt: { $gte: joinedAfter, $lte: joinedBefore },
      firstPlayAt: { $exists: true },
      leftAt: { $exists: false },
      checkinAt: { $exists: false },
      backfilled: { $ne: true }
    });
    expect(claim).toHaveBeenCalledWith({ guildId: "g1", checkinAt: { $exists: false } }, { $set: { checkinAt: new Date(NOW) } });
    expect(channel.send).toHaveBeenCalledOnce();
    expect(JSON.stringify(channel.send.mock.calls[0][0])).toContain(en.checkin.body);
    expect(sendGaEvents).toHaveBeenCalledWith(expect.anything(), [{ name: "checkin_card", params: { source: "topgg" } }]);
    expect(TelemetryService.getInstance().record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "feedback", event: "asked", source: "checkin", guildId: "g1" })
    );
    // The card goes away after a week, and the ended card does not ask the same day.
    expect(CHECKIN_POST_TTL_MS).toBe(7 * 86_400_000);
    expect(scheduled).toEqual([{ message: await channel.send.mock.results[0].value, ttlMs: CHECKIN_POST_TTL_MS }]);
    expect(ttls.get(checkinRecentKey("g1"))).toBe(FEEDBACK_ASK_GAP_S);
  });

  it("waits when the ended card asked how it sounded less than a day ago", async () => {
    ttls.set(sessionAskKey("g4"), SESSION_ASK_COOLDOWN_S - 3_600);
    const { claim, client } = setup([{ guildId: "g4", ref: "direct", ...joinedHoursAgo(60) }]);
    expect(await sweepCheckins(client, NOW)).toBe(0);
    expect(claim).not.toHaveBeenCalled();
  });

  it("respects servers that turned the now-playing card or tips off", async () => {
    for (const settings of [{ announceNowPlaying: false }, { tips: false }]) {
      const { claim, channel, client } = setup([{ guildId: "g2", ref: "direct", ...joinedHoursAgo(60) }], settings);
      expect(await sweepCheckins(client, NOW)).toBe(0);
      expect(claim).not.toHaveBeenCalled();
      expect(channel.send).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    }
  });

  it("waits when a return nudge went out less than a day ago", async () => {
    const { claim, client } = setup([{ guildId: "g3", ref: "direct", ...joinedHoursAgo(60, { returnNudgeAt: new Date(NOW - HOUR) }) }]);
    expect(await sweepCheckins(client, NOW)).toBe(0);
    expect(claim).not.toHaveBeenCalled();
  });
});

describe("answering the check-in", () => {
  const press = (customId: string, extra: Record<string, unknown> = {}) => {
    const interaction: any = {
      customId,
      guildId: "g9",
      user: { id: "1066182746399055993", username: "rook" },
      locale: "en-US",
      inCachedGuild: () => true,
      isButton: () => !extra.modal,
      isModalSubmit: () => Boolean(extra.modal),
      reply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined),
      ...extra
    };
    const route = getComponentHandler(customId)!;
    return { interaction, run: () => route.handler(interaction, route.args) };
  };

  it("👍 is stored as a check-in rating and thanked privately", async () => {
    const { interaction, run } = press("checkin:up");
    await run();
    expect(submitted[0]).toMatchObject({ source: "checkin", rating: "up", kind: "praise", guildId: "g9", context: "day-3 check-in" });
    expect(JSON.stringify(interaction.reply.mock.calls[0][0])).toContain(en.checkin.thanksUp);
  });

  it("takes one rating per member: a 👎 after a 👍 is not a second answer", async () => {
    await press("checkin:up").run();
    const fields = { getStringSelectValues: () => ["sound"], getTextInputValue: () => "" };
    const down = press("checkin:reason", { modal: true, fields });
    await down.run();
    expect(submitted).toHaveLength(1);
    expect(down.interaction.reply.mock.calls[0][0].content).toContain(en.sessionFeedback.already);
  });

  it("👎 and Suggest something open their modals; the answers are stored", async () => {
    const down = press("checkin:down");
    await down.run();
    expect(down.interaction.showModal.mock.calls[0][0].toJSON()).toMatchObject({ custom_id: "checkin:reason", title: en.checkin.downModalTitle });
    const suggest = press("checkin:suggest");
    await suggest.run();
    expect(suggest.interaction.showModal.mock.calls[0][0].toJSON().custom_id).toBe("checkin:idea");

    const fields = (text: string, reason?: string) => ({
      getStringSelectValues: () => (reason ? [reason] : []),
      getTextInputValue: () => text
    });
    await press("checkin:reason", { modal: true, fields: fields("no Deezer", "feature") }).run();
    await press("checkin:idea", { modal: true, fields: fields("a crossfade option") }).run();
    expect(submitted).toEqual([
      expect.objectContaining({ source: "checkin", rating: "down", reason: "feature", kind: "idea", message: "no Deezer" }),
      expect.objectContaining({ source: "checkin", kind: "idea", message: "a crossfade option" })
    ]);
    expect(submitted[1].rating).toBeUndefined();
  });
});
