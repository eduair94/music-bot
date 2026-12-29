import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../locales/en.json";
import { LATEST_MS, noteEarned, sessionNews, showEarned } from "../../../../modules/rewards/services/news";
import { DiscordPlayerService } from "../../../../services/discordPlayer";
import { PlayerPanelService } from "../../../../services/playerPanel";
import { badgeName, taskText } from "../../../../modules/rewards/services/views";
import { tasksFor } from "../../../../shared/rewards";

const at = Date.UTC(2026, 11, 29, 15);
const [first, second] = tasksFor("daily", at);
const got = (userId: string, over: object = {}) => ({ userId, tasks: [], badges: [], ...over });
let guild = 0;
let g = "";

beforeEach(() => {
  vi.useFakeTimers({ now: at });
  g = `g${++guild}`;
});
afterEach(() => vi.useRealTimers());

describe("the latest thing earned", () => {
  it("is nothing in a server where nobody earned anything", () => {
    noteEarned("another", [got("1", { tasks: [first] })]);
    expect(sessionNews.latest(g)).toBeNull();
  });

  it("puts everyone who finished the same task on one line, once each", () => {
    noteEarned(g, [got("1", { tasks: [first] }), got("2", { tasks: [first] })]);
    noteEarned(g, [got("1", { tasks: [first] })]);
    expect(sessionNews.latest(g)).toBe(`✅ ${taskText(first)} · <@1>, <@2>`);
  });

  it("names three people and counts the rest", () => {
    noteEarned(g, ["1", "2", "3", "4", "5"].map((id) => got(id, { tasks: [first] })));
    expect(sessionNews.latest(g)).toBe(`✅ ${taskText(first)} · <@1>, <@2>, <@3> +2`);
  });

  it("is a badge before a newer task, and the newest of two tasks", () => {
    noteEarned(g, [got("1", { tasks: [first] })]);
    vi.advanceTimersByTime(1000);
    noteEarned(g, [got("2", { tasks: [second] })]);
    expect(sessionNews.latest(g)).toContain(taskText(second));
    noteEarned(g, [got("3", { badges: ["doors_open"] })]);
    vi.advanceTimersByTime(1000);
    noteEarned(g, [got("4", { tasks: [first] })]);
    expect(sessionNews.latest(g)).toBe(`🏅 **${badgeName("doors_open")}** · <@3>`);
  });

  it("names the last to finish first, and nobody from before the last ten minutes", () => {
    noteEarned(g, ["1", "2", "3"].map((id) => got(id, { tasks: [first] })));
    vi.advanceTimersByTime(LATEST_MS);
    noteEarned(g, [got("4", { tasks: [first] })]);
    expect(sessionNews.latest(g)).toBe(`✅ ${taskText(first)} · <@4>`);
    vi.advanceTimersByTime(1000);
    noteEarned(g, [got("1", { tasks: [first] })]);
    expect(sessionNews.latest(g)).toBe(`✅ ${taskText(first)} · <@1>, <@4>`);
    expect(sessionNews.takeRecap(g)?.()).toContain("<@1>, <@4>, <@2> +1");
  });

  it("says today's amount in a session that outlasts the day", () => {
    noteEarned(g, [got("1", { tasks: [first] })]);
    vi.advanceTimersByTime(24 * 3600_000);
    const today = { ...first, target: first.target + 5 };
    noteEarned(g, [got("2", { tasks: [today] })]);
    expect(sessionNews.latest(g)).toBe(`✅ ${taskText(today)} · <@2>`);
  });

  it("goes away after ten minutes, and stays for the end of the session", () => {
    noteEarned(g, [got("1", { tasks: [first] })]);
    vi.advanceTimersByTime(LATEST_MS);
    expect(sessionNews.latest(g)).toBeNull();
    expect(sessionNews.takeRecap(g)?.()).toContain("<@1>");
  });
});

describe("showing it on the card", () => {
  const refresh = vi.spyOn(PlayerPanelService.getInstance(), "refresh").mockImplementation(() => undefined);
  const nodes = new Map<string, any>();
  vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue({ nodes } as any);
  beforeEach(() => void refresh.mockClear());

  it("draws the card again now, and once more when it is no longer new", () => {
    const queue = { deleted: false, currentTrack: {} };
    nodes.set(g, queue);
    expect(showEarned(g, [got("1", { badges: ["doors_open"] })])).toBe(queue);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LATEST_MS + 1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(sessionNews.latest(g)).toBeNull();
  });

  it("does nothing for nothing earned, or where no music plays", () => {
    nodes.set(g, { deleted: false, currentTrack: {} });
    showEarned(g, [got("1")]);
    // The music ended and the bot is still there: a badge found from the last card is not the next session's.
    nodes.set("over", { deleted: false, currentTrack: null, node: { isPlaying: () => false } });
    showEarned("over", [got("1", { badges: ["doors_open"] })]);
    expect(sessionNews.takeRecap("over")).toBeNull();
    expect(showEarned("silent", [got("1", { badges: ["doors_open"] })])).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    expect(sessionNews.latest("silent")).toBeNull();
  });
});

describe("what the session earned", () => {
  it("lists badges first and starts the next session clean", () => {
    noteEarned(g, [got("1", { tasks: [first], badges: ["doors_open"] })]);
    expect(sessionNews.takeRecap(g)?.()).toBe(
      `**${en.rewards.news.session}**\n🏅 **${badgeName("doors_open")}** · <@1>\n✅ ${taskText(first)} · <@1>`
    );
    expect(sessionNews.takeRecap(g)).toBeNull();
    expect(sessionNews.latest(g)).toBeNull();
  });

  it("stops at five lines and says how many more", () => {
    const badges = ["doors_open", "streak_3", "early", "streak_7", "hours_10", "artists_25", "requests_50"] as const;
    noteEarned(g, [got("1", { badges: [...badges] })]);
    const lines = sessionNews.takeRecap(g)!().split("\n");
    expect(lines).toHaveLength(7);
    expect(lines.at(-1)).toBe("-# +2");
  });
});
