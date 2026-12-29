import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../locales/en.json";
import { LATEST_MS, noteEarned, sessionNews } from "../../../../modules/rewards/services/news";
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

  it("goes away after ten minutes, and stays for the end of the session", () => {
    noteEarned(g, [got("1", { tasks: [first] })]);
    vi.advanceTimersByTime(LATEST_MS);
    expect(sessionNews.latest(g)).toBeNull();
    expect(sessionNews.takeRecap(g)?.()).toContain("<@1>");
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
