import { beforeEach, describe, expect, it, vi } from "vitest";
import { badgeStates, tasksFor, taskStates } from "../../../../shared/rewards";

const readPass = vi.fn();
const chooseSkin = vi.fn(async () => true);
vi.mock("../../../../shared/rewardsRead", async (original) => ({
  ...(await original<typeof import("../../../../shared/rewardsRead")>()),
  readPass: (...args: unknown[]) => readPass(...args),
  chooseSkin: (...args: unknown[]) => (chooseSkin as any)(...args),
  markSeen: vi.fn(async () => undefined)
}));
const weekTop = vi.fn(async () => [] as Array<{ userId: string; value: number }>);
const weekRankOf = vi.fn(async () => null as { rank: number; value: number } | null);
vi.mock("../../../../modules/rewards/services/progress", () => ({
  weekTop: () => weekTop(),
  weekRankOf: () => weekRankOf(),
  grantBadges: vi.fn(async () => [])
}));
vi.mock("../../../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true, isConnected: () => false }) } }));
const redisSet = vi.fn(async () => "OK" as string | null);
vi.mock("../../../../shared/services/redis", () => ({ getRedis: () => ({ set: redisSet }) }));

import { TelemetryService } from "../../../../services/telemetry";
import { buildBadgePost } from "../../../../modules/rewards/services/announce";
import { handleRewardsComponent } from "../../../../modules/rewards/services/components";
import { buildTab, type Tab, TABS } from "../../../../modules/rewards/services/views";

const at = Date.UTC(2026, 11, 28, 15);
const facts = {
  tasks: 3, fullWeeks: 0, bestStreak: 4, minutes: 540, together: 20, requests: 9, artists: 12,
  podiums: 0, referrals: 0, reports: 0, early: 1, encore: 0, weekend: 0
};
const passOf = (over: object = {}) => ({
  daily: taskStates(tasksFor("daily", at), { listen: 5, together: 0, request: 0, artists: [], days: [], done: [] }),
  dailyEndsAt: at + 1000,
  weekly: taskStates(tasksFor("weekly", at), null),
  weeklyEndsAt: at + 2000,
  event: null,
  next: { kind: "encore", startsAt: at + 3000 },
  badges: badgeStates(facts, ["doors_open", "streak_3", "early"]),
  fresh: [],
  skin: null,
  referrals: 0,
  week: { points: 40, rank: 12 },
  ...over
});
const user = { id: "111111111111111111", username: "rook", globalName: null } as any;
const who = { user, name: "rook", guildId: "g1" };

/** Everything inside a Components V2 message, flat. */
function flat(built: { components: any[] }): any[] {
  const walk = (c: any): any[] => [c, ...(c.components ?? []).flatMap(walk), ...(c.accessory ? [c.accessory] : [])];
  return built.components.flatMap((c) => walk(c.toJSON()));
}
const textOf = (built: { components: any[] }) => flat(built).filter((c) => c.type === 10).map((c) => c.content).join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  readPass.mockResolvedValue(passOf());
  redisSet.mockResolvedValue("OK");
});

describe("the Pass", () => {
  it.each(TABS)("builds the %s tab inside Discord's limits", async (tab: Tab) => {
    const built = await buildTab(tab, who);
    const parts = flat(built);
    expect(parts.length).toBeLessThanOrEqual(40);
    expect(textOf(built).length).toBeLessThan(4000);
    expect(textOf(built)).not.toMatch(/rewards\.|undefined|\{\w+\}/);
    const ids = parts.map((c) => c.custom_id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    for (const row of parts.filter((c) => c.type === 1)) expect(row.components.length).toBeLessThanOrEqual(5);
    // The tab they are on is the only disabled one.
    expect(parts.filter((c) => c.custom_id?.startsWith("rewards:tab:") && c.disabled).map((c) => c.custom_id)).toEqual([`rewards:tab:${tab}`]);
  }, 30_000);

  it("offers only unlocked skins, plus the usual art", async () => {
    const select = flat(await buildTab("skins", who)).find((c) => c.custom_id === "rewards:skin");
    expect(select.options.map((o: any) => o.value)).toEqual(["usual", "booth"]);
    readPass.mockResolvedValue(passOf({ badges: badgeStates(facts, []) }));
    expect(flat(await buildTab("skins", who)).some((c) => c.custom_id === "rewards:skin")).toBe(false);
  }, 30_000);

  it("shows the gap to the next place, and a rank below the list", async () => {
    weekTop.mockResolvedValue([{ userId: "2", value: 50 }, { userId: user.id, value: 40 }]);
    weekRankOf.mockResolvedValue({ rank: 2, value: 40 });
    expect(textOf(await buildTab("ranking", who))).toContain("11 pts to the next place");
    weekRankOf.mockResolvedValue({ rank: 31, value: 4 });
    expect(textOf(await buildTab("ranking", who))).toContain("#31");
  });

  it("gives a personal invite link", async () => {
    expect(textOf(await buildTab("invite", who))).toContain(`ref=u-${user.id}`);
  });
});

/** A press by `user` in server g1. */
const press = (over: object = {}) => {
  const i: any = {
    user, guildId: "g1", deferred: false, replied: false,
    inCachedGuild: () => false, isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferReply: vi.fn(async () => void (i.deferred = true)), deferUpdate: vi.fn(async () => void (i.deferred = true)),
    editReply: vi.fn(async () => undefined), reply: vi.fn(async () => undefined), followUp: vi.fn(async () => undefined),
    ...over
  };
  return i;
};

describe("presses", () => {
  it("open answers privately", async () => {
    const i = press();
    await handleRewardsComponent(i, ["open"]);
    expect(i.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(i.editReply).toHaveBeenCalledOnce();
  });

  it("showing off twice in a row is refused privately", async () => {
    redisSet.mockResolvedValue(null);
    const i = press();
    await handleRewardsComponent(i, ["show"]);
    expect(i.deferReply).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: 64 }));
  });

  it("the skin select stores a known skin and ignores anything else", async () => {
    const select = { isButton: () => false, isStringSelectMenu: () => true };
    await handleRewardsComponent(press({ ...select, values: ["booth"] }), ["skin"]);
    expect(chooseSkin).toHaveBeenLastCalledWith(expect.anything(), user.id, "booth");
    await handleRewardsComponent(press({ ...select, values: ["nope"] }), ["skin"]);
    expect(chooseSkin).toHaveBeenLastCalledWith(expect.anything(), user.id, null);
  }, 30_000);

  it("says so when the read fails instead of leaving the press hanging", async () => {
    readPass.mockRejectedValue(new Error("down"));
    const i = press();
    await handleRewardsComponent(i, ["tab", "ranking"]);
    expect(i.followUp).toHaveBeenCalledWith(expect.objectContaining({ flags: 64 }));
  });
});

describe("counting what people use of the Pass", () => {
  const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
  const used = () => record.mock.calls.map(([e]) => { const { ts: _ts, ...rest } = e as any; return rest; });
  const by = { kind: "pass", guildId: "g1", userId: user.id };

  it("notes where it was opened, and opens from a button that does not say", async () => {
    await handleRewardsComponent(press(), ["open", "panel"]);
    await handleRewardsComponent(press(), ["open"]);
    await handleRewardsComponent(press(), ["open", "made-up"]);
    expect(used()).toEqual([{ ...by, event: "open", source: "panel" }, { ...by, event: "open" }, { ...by, event: "open" }]);
  });

  it("notes the tab looked at and the skin put on", async () => {
    await handleRewardsComponent(press(), ["tab", "ranking"]);
    await handleRewardsComponent(press({ isButton: () => false, isStringSelectMenu: () => true, values: ["booth"] }), ["skin"]);
    expect(used()).toEqual([{ ...by, event: "tab", source: "ranking" }, { ...by, event: "skin", source: "booth" }]);
  }, 30_000);
});

describe("the badge post", () => {
  it("names people without pinging and leaves out a button no bot here would answer", async () => {
    const post = await buildBadgePost([{ userId: "5", badges: ["doors_open", "streak_3", "early", "hours_10"] }]);
    expect(post.allowedMentions).toEqual({ parse: [] });
    const text = textOf(post as any);
    expect(text).toContain("<@5>");
    expect(text).toContain("1 more");
    expect(text).toContain("Ticket Booth");
    // The commands registry is empty here, as on a fleet bot.
    expect(flat(post as any).map((c) => c.custom_id).filter(Boolean)).toEqual(["levels:off"]);
  }, 30_000);
});
