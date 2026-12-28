import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 24/7 that ran out was announced with one line of text naming Founder and
// the vote, with nothing to press. It carries the paywall's own buttons now.

const state = vi.hoisted(() => ({ trial: null as { endsAt: Date; active: boolean } | null, entitled: false, settings: [] as any[] }));

vi.mock("../../services/discordPlayer", async (original) => ({
  ...(await original<object>()),
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => null, getQueue: () => null }) }
}));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: {
    getInstance: () => ({ getSettings: async () => ({}), updateSettings: async () => undefined, getStay247Guilds: async () => state.settings })
  }
}));
vi.mock("../../services/growth/stay247Trial", async (original) => ({ ...(await original<object>()), stay247Trial: async () => state.trial }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: async () => state.entitled }));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en" }));

import { Stay247Service } from "../../services/stay247";
import { PATREON_URL, TOPGG_VOTE_URL } from "../../shared/links";

const enabledAt = new Date("2026-12-26T14:44:00Z");
const endsAt = new Date("2026-12-27T14:43:00Z");

async function sweep() {
  const send = vi.fn(async (_message: any) => undefined);
  const guild = { id: "g1", name: "Server", channels: { cache: new Map([["t1", { isTextBased: () => true, send }]]) } };
  const service = Stay247Service.getInstance() as any;
  service.client = { guilds: { cache: new Map([["g1", guild]]) } };
  state.settings = [{ guildId: "g1", stay247: { enabled: true, voiceChannelId: "v1", textChannelId: "t1", enabledBy: "u1", enabledAt } }];
  await service.sweep();
  return send;
}

const urlsOf = (message: any): string[] => message.components.flatMap((row: any) => row.toJSON().components.map((button: any) => button.url));

describe("the notice when 24/7 goes off", () => {
  beforeEach(() => {
    vi.stubEnv("TOPGG_TOKEN", "token");
    state.trial = { endsAt, active: false };
    state.entitled = false;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("offers Founder and the vote as buttons when the free first day ends", async () => {
    const send = await sweep();
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0][0];
    expect(message.content).toContain("free first day");
    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(urlsOf(message)).toEqual(expect.arrayContaining([PATREON_URL, TOPGG_VOTE_URL]));
  });

  it("offers them too when a member's vote or Founder ran out", async () => {
    state.trial = null;
    const message = (await sweep()).mock.calls[0][0];
    expect(message.content).toContain("no longer has Founder");
    expect(urlsOf(message)).toContain(TOPGG_VOTE_URL);
  });

  it("leaves the vote out while the bot has no top.gg listing", async () => {
    vi.stubEnv("TOPGG_TOKEN", "");
    const urls = urlsOf((await sweep()).mock.calls[0][0]);
    expect(urls).toContain(PATREON_URL);
    expect(urls).not.toContain(TOPGG_VOTE_URL);
  });

  it("says nothing while 24/7 is still paid for", async () => {
    state.entitled = true;
    expect(await sweep()).not.toHaveBeenCalled();
  });
});
