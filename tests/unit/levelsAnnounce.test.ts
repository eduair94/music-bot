import { PermissionFlagsBits } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../shared/services/redis", () => ({ getRedis: () => ({ set: async () => "OK" }) }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({}), updateSettings: async () => ({}) }) }
}));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en" }));
vi.mock("../../services/expiringPosts", () => ({ scheduleDelete: vi.fn(async () => undefined) }));

import { announceLevelUps, buildLevelUpPost, handleLevelsComponent, levelUpLine } from "../../services/levels/announce";
import { scheduleDelete } from "../../services/expiringPosts";

const queue = { guild: { id: "g1" } } as any;

function channel() {
  const sent: any[] = [];
  return { sent, send: vi.fn(async (msg: any) => (sent.push(msg), { id: "m1" })) };
}

beforeEach(() => vi.mocked(scheduleDelete).mockClear());

describe("level-up lines", () => {
  it("says a plain level", () => {
    expect(levelUpLine({ userId: "1", name: "a", from: 2, to: 3 })).toBe("⬆️ <@1> reached **level 3**.");
  });

  it("says a new tier", () => {
    expect(levelUpLine({ userId: "1", name: "a", from: 4, to: 5 })).toContain("is now **Front Row**");
  });

  it("says the poster unlock at level 10, even when a jump skips past it", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    expect(levelUpLine({ userId: "1", name: "a", from: 9, to: 10 })).toMatch(/^🎨 .*Backstage.*poster/);
    expect(levelUpLine({ userId: "1", name: "a", from: 8, to: 11 })).toMatch(/^🎨/);
    delete process.env.OPENAI_API_KEY;
  });

  it("says the Backstage tier instead while posters are off", () => {
    delete process.env.OPENAI_API_KEY;
    expect(levelUpLine({ userId: "1", name: "a", from: 9, to: 10 })).toMatch(/^🎟️ .*Backstage/);
  });

  it("never pings and carries the off button", () => {
    const post = buildLevelUpPost([{ userId: "1", name: "a", from: 2, to: 3 }]);
    expect(post.allowedMentions).toEqual({ parse: [] });
    expect(post.components[0].toJSON().components[0]).toMatchObject({ custom_id: "levels:off" });
  });

  it("lists at most five people", () => {
    const ups = Array.from({ length: 8 }, (_, i) => ({ userId: String(i), name: "x", from: 1, to: 2 }));
    expect(buildLevelUpPost(ups).content.split("\n")).toHaveLength(6);
  });
});

describe("announceLevelUps", () => {
  const up = [{ userId: "1", name: "a", from: 2, to: 3 }];

  it("posts once and schedules the delete", async () => {
    const ch = channel();
    expect(await announceLevelUps(queue, up, { settings: async () => ({}), claim: async () => true, channel: () => ch })).toBe(true);
    expect(ch.send).toHaveBeenCalledTimes(1);
    expect(scheduleDelete).toHaveBeenCalledWith({ id: "m1" }, 120_000);
  });

  it("stays quiet when the server turned level-ups off", async () => {
    const ch = channel();
    expect(await announceLevelUps(queue, up, { settings: async () => ({ levelUps: false }), claim: async () => true, channel: () => ch })).toBe(false);
    expect(ch.send).not.toHaveBeenCalled();
  });

  it("stays quiet inside the server's gap or without a writable channel", async () => {
    const ch = channel();
    expect(await announceLevelUps(queue, up, { settings: async () => ({}), claim: async () => false, channel: () => ch })).toBe(false);
    expect(await announceLevelUps(queue, up, { settings: async () => ({}), claim: async () => true, channel: () => null })).toBe(false);
    expect(ch.send).not.toHaveBeenCalled();
  });

  it("never throws when sending fails", async () => {
    const ch = { send: vi.fn(async () => Promise.reject(new Error("Missing Access"))) };
    expect(await announceLevelUps(queue, up, { settings: async () => ({}), claim: async () => true, channel: () => ch })).toBe(false);
  });
});

describe("turn off button", () => {
  function button(canManage: boolean) {
    return {
      guildId: "g1",
      isButton: () => true,
      memberPermissions: { has: (p: bigint) => canManage && p === PermissionFlagsBits.ManageGuild },
      reply: vi.fn(async (r: any) => r)
    } as any;
  }

  it("lets Manage Server turn level-ups off", async () => {
    const update = vi.fn(async () => undefined);
    const interaction = button(true);
    await handleLevelsComponent(interaction, ["off"], { updateSettings: update });
    expect(update).toHaveBeenCalledWith("g1", { levelUps: false });
    expect(interaction.reply.mock.calls[0][0].content).toMatch(/^✅/);
  });

  it("refuses everyone else", async () => {
    const update = vi.fn(async () => undefined);
    const interaction = button(false);
    await handleLevelsComponent(interaction, ["off"], { updateSettings: update });
    expect(update).not.toHaveBeenCalled();
    expect(interaction.reply.mock.calls[0][0].content).toMatch(/^🔒/);
  });
});
