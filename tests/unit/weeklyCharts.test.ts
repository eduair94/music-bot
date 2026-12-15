import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Weekly ritual, opt-in: a server manager subscribes a channel with
// /settings weeklycharts; every Monday the primary posts "This week's Top 50
// in <country>" there with Play and "Start a /guess round" buttons. One post
// per server per ISO week (Redis lock), deleted before the next one.

const { keys, fetchChart, scheduleDelete, runPlay, ruleRefusal, subs } = vi.hoisted(() => ({
  keys: new Map<string, string>(),
  fetchChart: { fn: null as any },
  scheduleDelete: { fn: null as any },
  runPlay: { fn: null as any },
  ruleRefusal: { value: null as string | null },
  subs: new Map<string, any>()
}));

vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/services/redis", () => ({
  getRedis: () => ({
    set: async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes("NX") && keys.has(key)) return null;
      keys.set(key, value);
      return "OK";
    },
    exists: async (key: string) => (keys.has(key) ? 1 : 0),
    del: async (key: string) => (keys.delete(key) ? 1 : 0)
  })
}));
vi.mock("../../services/charts", async (original) => ({
  ...(await original<object>()),
  fetchChart: (...args: unknown[]) => fetchChart.fn(...args)
}));
vi.mock("../../services/expiringPosts", () => ({ scheduleDelete: (...args: unknown[]) => scheduleDelete.fn(...args) }));
vi.mock("../../utils/playFlow", () => ({ runPlay: (...args: unknown[]) => runPlay.fn(...args) }));
vi.mock("../../utils/serverRules", async (original) => ({
  ...(await original<object>()),
  serverRuleMessage: async () => ruleRefusal.value,
  isCommandDisabled: async () => false
}));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en" }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true, isConnected: () => true }) } }));
vi.mock("../../models/WeeklyChartSubscription", () => {
  const model = {
    find: () => ({ lean: async () => [...subs.values()] }),
    findOne: (q: { guildId: string }) => ({ lean: async () => subs.get(q.guildId) ?? null }),
    updateOne: async (q: { guildId: string }, update: { $set: Record<string, unknown>; $setOnInsert?: Record<string, unknown> }) => {
      const existing = subs.get(q.guildId);
      subs.set(q.guildId, { ...(existing ?? { guildId: q.guildId, ...update.$setOnInsert }), ...update.$set });
      return { modifiedCount: 1 };
    },
    deleteOne: async (q: { guildId: string }) => ({ deletedCount: subs.delete(q.guildId) ? 1 : 0 })
  };
  return { WeeklyChartSubscription: model, default: model };
});

import en from "../../locales/en.json";
import { chartUrl, marketByCode } from "../../services/charts";
import { parsePlayCustomId } from "../../services/guessGame";
import { TelemetryService } from "../../services/telemetry";
import {
  buildWeeklyChartsCard,
  runWeeklyCharts,
  setWeeklyCharts,
  WEEKLY_CHARTS_GIVE_UP_WEEKS,
  WEEKLY_CHARTS_HOUR_UTC,
  weeklyChartsDue,
  weeklyChartsLockKey
} from "../../services/weeklyCharts";
import { onResetComponent } from "../../commands/settings/systemHandler";
import { GuildSettingsService } from "../../services/guildSettings";
import { handleWeeklyCharts } from "../../commands/settings/weeklyChartsHandler";
import { getComponentHandler } from "../../structs/componentRouter";

const MONDAY = Date.parse("2026-12-14T16:00:00Z");
const chart = (code: string, count = 50) => ({
  kind: "collection",
  title: `Spotify Top ${count} · ${code}`,
  url: chartUrl(code, "top", 50),
  thumbnail: "https://i.scdn.co/image/cover1",
  songs: Array.from({ length: count }, (_, i) => ({ title: `Hit ${i + 1}`, artist: `Singer ${i + 1}`, durationSec: null, thumbnail: null })),
  type: "playlist"
});

beforeEach(() => {
  keys.clear();
  subs.clear();
  ruleRefusal.value = null;
  fetchChart.fn = vi.fn(async (market: { code: string }) => chart(market.code));
  scheduleDelete.fn = vi.fn(async () => undefined);
  runPlay.fn = vi.fn(async () => null);
  vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("when the weekly post goes out", () => {
  it("is due from Monday afternoon (UTC) until the week ends", () => {
    expect(WEEKLY_CHARTS_HOUR_UTC).toBe(16);
    expect(weeklyChartsDue(new Date("2026-12-14T15:59:00Z"))).toBe(false);
    expect(weeklyChartsDue(new Date("2026-12-14T16:00:00Z"))).toBe(true);
    expect(weeklyChartsDue(new Date("2026-12-17T09:00:00Z"))).toBe(true);
    expect(weeklyChartsDue(new Date("2026-12-20T23:59:00Z"))).toBe(true);
  });

  it("locks per server and ISO week", () => {
    expect(weeklyChartsLockKey("2026-W51", "g1")).toBe("charts:weekly:2026-W51:g1");
  });
});

describe("buildWeeklyChartsCard", () => {
  it("names the week's Top 50 of the country, lists the top 10 and offers Play, a guess round and the full chart", () => {
    const json = buildWeeklyChartsCard(chart("ar") as any, marketByCode("ar")!, { locale: "en", guess: true }).toJSON() as any;
    const flat = JSON.stringify(json);
    expect(flat).toContain("🇦🇷");
    expect(flat).toContain(en.weekly.title.replace("{country}", "Argentina"));
    expect(flat).toContain("1. **Hit 1** — Singer 1");
    expect(flat).toContain("10. **Hit 10** — Singer 10");
    expect(flat).not.toContain("Hit 11");
    expect(flat).toContain(en.weekly.more.replace("{count}", "40"));
    expect(flat).not.toMatch(/\{\w+\}/);
    const buttons = json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);
    expect(buttons.map((b: any) => b.custom_id ?? b.url)).toEqual(["weekly:play:ar", "guessplay:weekly", chartUrl("ar", "top", 50)]);
    expect(buttons[0].label).toBe(en.weekly.playButton);
    expect(buttons[1].label).toBe(en.weekly.guessButton);
  });

  it("leaves the game out where /guess is off", () => {
    const json = buildWeeklyChartsCard(chart("ar") as any, marketByCode("ar")!, { locale: "en", guess: false }).toJSON() as any;
    const ids = json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components).map((b: any) => b.custom_id);
    expect(ids).not.toContain("guessplay:weekly");
  });
});

describe("runWeeklyCharts", () => {
  function setup(guilds: Record<string, { canPost?: boolean; send?: any; noChannel?: boolean }>) {
    const sent: { guildId: string; payload: any }[] = [];
    const cache = new Map<string, any>();
    for (const [id, opts] of Object.entries(guilds)) {
      const channel = {
        id: `c-${id}`,
        isTextBased: () => true,
        isSendable: () => true,
        type: 0,
        permissionsFor: () => ({ has: () => opts.canPost !== false }),
        send:
          opts.send ??
          vi.fn(async (payload: unknown) => {
            sent.push({ guildId: id, payload });
            return { id: `m-${id}`, channelId: `c-${id}`, client: { user: { id: "bot" } }, delete: vi.fn() };
          })
      };
      const channels = opts.noChannel ? new Map() : new Map([[`c-${id}`, channel]]);
      cache.set(id, { id, name: id, members: { me: {} }, channels: { cache: channels }, channel });
    }
    return { client: { guilds: { cache } } as any, sent, cache };
  }

  it("does nothing before Monday's slot", async () => {
    subs.set("g1", { guildId: "g1", channelId: "c-g1", country: "ar" });
    const { client } = setup({ g1: {} });
    expect(await runWeeklyCharts(client, new Date("2026-12-14T10:00:00Z"))).toBe(0);
    expect(fetchChart.fn).not.toHaveBeenCalled();
  });

  it("posts once per server per week, fetching each country once, and deletes the post before the next one", async () => {
    subs.set("g1", { guildId: "g1", channelId: "c-g1", country: "ar" });
    subs.set("g2", { guildId: "g2", channelId: "c-g2", country: "ar" });
    subs.set("g3", { guildId: "g3", channelId: "c-g3", country: "us" });
    const { client, sent } = setup({ g1: {}, g2: {}, g3: {} });

    expect(await runWeeklyCharts(client, new Date(MONDAY))).toBe(3);
    expect(fetchChart.fn).toHaveBeenCalledTimes(2);
    expect(sent.map((s) => s.guildId).sort()).toEqual(["g1", "g2", "g3"]);
    expect(keys.has(weeklyChartsLockKey("2026-W51", "g1"))).toBe(true);
    const [, ttl] = scheduleDelete.fn.mock.calls[0];
    expect(ttl).toBeGreaterThan(6 * 86_400_000);
    expect(ttl).toBeLessThan(7 * 86_400_000);

    // An hour later (or after a restart) the week is done.
    expect(await runWeeklyCharts(client, new Date(MONDAY + 3_600_000))).toBe(0);
    expect(sent).toHaveLength(3);
  });

  it("records a channel it may not post in as an error and does not try again that week", async () => {
    subs.set("g4", { guildId: "g4", channelId: "c-g4", country: "ar" });
    const { client, sent } = setup({ g4: { canPost: false } });
    expect(await runWeeklyCharts(client, new Date(MONDAY))).toBe(0);
    expect(sent).toHaveLength(0);
    expect(TelemetryService.getInstance().record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", guildId: "g4", message: expect.stringMatching(/^weekly charts:/) })
    );
    expect(keys.has(weeklyChartsLockKey("2026-W51", "g4"))).toBe(true);
  });

  it("records a refused send without crashing the sweep", async () => {
    subs.set("g5", { guildId: "g5", channelId: "c-g5", country: "ar" });
    subs.set("g6", { guildId: "g6", channelId: "c-g6", country: "ar" });
    const refused = vi.fn(async () => Promise.reject(Object.assign(new Error("Missing Access"), { code: 50001 })));
    const { client, sent } = setup({ g5: { send: refused }, g6: {} });
    expect(await runWeeklyCharts(client, new Date(MONDAY))).toBe(1);
    expect(sent.map((s) => s.guildId)).toEqual(["g6"]);
    expect(TelemetryService.getInstance().record).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", guildId: "g5", message: expect.stringContaining("50001") })
    );
  });

  it("tries again next hour when Discord had a hiccup (the week's lock is taken only by a post)", async () => {
    subs.set("g8", { guildId: "g8", channelId: "c-g8", country: "ar" });
    const hiccup = vi.fn(async () => Promise.reject(Object.assign(new Error("Service Unavailable"), { status: 503 })));
    const first = setup({ g8: { send: hiccup } });
    expect(await runWeeklyCharts(first.client, new Date(MONDAY))).toBe(0);
    expect(keys.has(weeklyChartsLockKey("2026-W51", "g8"))).toBe(false);
    const second = setup({ g8: {} });
    expect(await runWeeklyCharts(second.client, new Date(MONDAY + 3_600_000))).toBe(1);
    expect(subs.has("g8")).toBe(true);
  });

  it("drops the subscription when its channel was deleted", async () => {
    subs.set("g9", { guildId: "g9", channelId: "c-g9", country: "ar" });
    expect(await runWeeklyCharts(setup({ g9: { noChannel: true } }).client, new Date(MONDAY))).toBe(0);
    expect(subs.has("g9")).toBe(false);

    subs.set("g10", { guildId: "g10", channelId: "c-g10", country: "ar" });
    const unknown = vi.fn(async () => Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 })));
    expect(await runWeeklyCharts(setup({ g10: { send: unknown } }).client, new Date(MONDAY))).toBe(0);
    expect(subs.has("g10")).toBe(false);
  });

  it("gives up after two weeks it could not post, and forgives a week once it posts again", async () => {
    expect(WEEKLY_CHARTS_GIVE_UP_WEEKS).toBe(2);
    subs.set("g11", { guildId: "g11", channelId: "c-g11", country: "ar" });
    const blocked = setup({ g11: { canPost: false } });
    await runWeeklyCharts(blocked.client, new Date(MONDAY));
    expect(subs.get("g11")).toMatchObject({ failedWeeks: 1 });
    await runWeeklyCharts(setup({ g11: {} }).client, new Date(MONDAY + 7 * 86_400_000));
    expect(subs.get("g11").failedWeeks).toBe(0);
    await runWeeklyCharts(blocked.client, new Date(MONDAY + 14 * 86_400_000));
    expect(subs.has("g11")).toBe(true);
    await runWeeklyCharts(blocked.client, new Date(MONDAY + 21 * 86_400_000));
    expect(subs.has("g11")).toBe(false);
  });

  it("starts the Monday after subscribing once this week's post time has passed", async () => {
    const TUESDAY = MONDAY + 86_400_000;
    await setWeeklyCharts("g12", { channelId: "c-g12", country: "ar", userId: "u1" }, new Date(TUESDAY));
    const { client, sent } = setup({ g12: {} });
    expect(await runWeeklyCharts(client, new Date(TUESDAY + 3_600_000))).toBe(0);
    expect(await runWeeklyCharts(client, new Date(MONDAY + 7 * 86_400_000))).toBe(1);
    expect(sent).toHaveLength(1);

    // Set up on Monday morning: that afternoon's post is the first.
    await setWeeklyCharts("g13", { channelId: "c-g13", country: "ar", userId: "u1" }, new Date(MONDAY - 6 * 3_600_000));
    expect(await runWeeklyCharts(setup({ g13: {} }).client, new Date(MONDAY))).toBe(1);
  });

  it("tries again next hour when the chart could not be fetched", async () => {
    subs.set("g7", { guildId: "g7", channelId: "c-g7", country: "ar" });
    fetchChart.fn = vi.fn(async () => null);
    const { client } = setup({ g7: {} });
    expect(await runWeeklyCharts(client, new Date(MONDAY))).toBe(0);
    expect(keys.has(weeklyChartsLockKey("2026-W51", "g7"))).toBe(false);
  });
});

describe("the weekly post's buttons", () => {
  const press = (customId: string) => {
    const interaction: any = {
      customId,
      guildId: "g1",
      inCachedGuild: () => true,
      isButton: () => true,
      reply: vi.fn(async () => undefined)
    };
    const route = getComponentHandler(customId)!;
    return { interaction, run: () => route.handler(interaction, route.args) };
  };

  it("▶️ plays the chart through the /charts pipeline", async () => {
    const { interaction, run } = press("weekly:play:ar");
    await run();
    expect(runPlay.fn).toHaveBeenCalledWith({ interaction, query: chartUrl("ar", "top", 50) });
  });

  it("follows the server's rules for /charts", async () => {
    ruleRefusal.value = "🚫 /charts is disabled";
    const { interaction, run } = press("weekly:play:ar");
    await run();
    expect(runPlay.fn).not.toHaveBeenCalled();
    expect(interaction.reply.mock.calls[0][0].content).toBe("🚫 /charts is disabled");
  });

  it("the game button starts a top-hits round", () => {
    expect(parsePlayCustomId(["weekly"])).toMatchObject({ source: "weekly", genre: "top" });
  });
});

describe("/settings reset", () => {
  it("turns the weekly post off too", async () => {
    subs.set("g1", { guildId: "g1", channelId: "c9", country: "ar" });
    vi.spyOn(GuildSettingsService.getInstance(), "resetSettings").mockResolvedValue(undefined as any);
    const interaction: any = { guildId: "g1", update: vi.fn(async () => undefined) };
    await onResetComponent(interaction, "confirm");
    expect(subs.has("g1")).toBe(false);
  });
});

describe("/settings weeklycharts", () => {
  function ctx(options: { channel?: any; country?: string; off?: boolean }, guildLocale = "es-AR") {
    const interaction: any = {
      guildId: "g1",
      guildLocale,
      locale: "en-US",
      user: { id: "u1" },
      guild: { id: "g1", members: { me: {} } },
      options: {
        getChannel: () => options.channel ?? null,
        getString: (name: string) => (name === "country" ? options.country ?? null : null),
        getBoolean: (name: string) => (name === "off" ? options.off ?? null : null)
      },
      reply: vi.fn(async () => undefined)
    };
    return { interaction, guildId: "g1", settings: {} as any, settingsService: {} as any };
  }
  const channel = (canPost = true) => ({ id: "c9", toString: () => "<#c9>", permissionsFor: () => ({ has: () => canPost }) });
  const replyOf = (c: ReturnType<typeof ctx>) => c.interaction.reply.mock.calls[0][0].content as string;

  it("subscribes a channel, with the server's country by default", async () => {
    const c = ctx({ channel: channel() });
    await handleWeeklyCharts(c);
    expect(subs.get("g1")).toMatchObject({ guildId: "g1", channelId: "c9", country: "ar", createdBy: "u1" });
    expect(replyOf(c)).toBe(`📅 ${en.weekly.subscribed.replace("{country}", "🇦🇷 Argentina").replace("{channel}", "<#c9>")}`);
  });

  it("takes a country by code or name, and changes it on an existing subscription", async () => {
    await handleWeeklyCharts(ctx({ channel: channel(), country: "mx" }));
    expect(subs.get("g1").country).toBe("mx");
    await handleWeeklyCharts(ctx({ country: "Japan" }));
    expect(subs.get("g1")).toMatchObject({ channelId: "c9", country: "jp" });
  });

  it("falls back to Global when the server's language names no market", async () => {
    await handleWeeklyCharts(ctx({ channel: channel() }, "eo"));
    expect(subs.get("g1").country).toBe("global");
  });

  it("refuses a channel it cannot post in", async () => {
    const c = ctx({ channel: channel(false) });
    await handleWeeklyCharts(c);
    expect(subs.has("g1")).toBe(false);
    expect(replyOf(c)).toContain(en.weekly.cantPost.replace("{channel}", "<#c9>"));
  });

  it("turns off, and says how things stand without options", async () => {
    const none = ctx({});
    await handleWeeklyCharts(none);
    expect(replyOf(none)).toMatch(/No weekly post yet/);

    await handleWeeklyCharts(ctx({ channel: channel() }));
    const status = ctx({});
    await handleWeeklyCharts(status);
    expect(replyOf(status)).toContain("<#c9>");
    expect(replyOf(status)).toContain("Argentina");

    const off = ctx({ off: true });
    await handleWeeklyCharts(off);
    expect(subs.has("g1")).toBe(false);
    expect(replyOf(off)).toContain(en.weekly.off);
    expect(off.interaction.reply.mock.calls[0][0].flags & 64).toBe(64);
  });
});
