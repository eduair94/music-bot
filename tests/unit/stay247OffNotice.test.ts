import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the channel reads when 24/7 goes off by itself, through the real sweep.

const state = vi.hoisted(() => ({ trial: null as { endsAt: Date; active: boolean } | null, entitled: false, totalPlaytime: 0, playingMs: 0, rows: [] as any[] }));

vi.mock("../../services/discordPlayer", async (original) => ({
  ...(await original<object>()),
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => null, getQueue: () => (state.playingMs ? { currentTrack: {}, tracks: { size: 0 }, options: {} } : null), openTrackPlayedMs: () => state.playingMs }) }
}));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: {
    getInstance: () => ({ getSettings: async () => ({ totalPlaytime: state.totalPlaytime }), updateSettings: async () => undefined, getStay247Guilds: async () => state.rows })
  }
}));
vi.mock("../../services/growth/stay247Trial", async (original) => ({ ...(await original<object>()), stay247Trial: async () => state.trial }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: async () => state.entitled }));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "es" }));

import { Stay247Service } from "../../services/stay247";
import { PATREON_URL, TOPGG_VOTE_URL } from "../../shared/links";

const enabledAt = new Date("2026-12-26T14:44:00Z");
const endsAt = new Date("2026-12-27T14:43:00Z");

async function sweep() {
  const send = vi.fn(async (_message: any) => undefined);
  const guild = { id: "g1", name: "Server", channels: { cache: new Map([["t1", { isTextBased: () => true, send }]]) } };
  const service = Stay247Service.getInstance() as any;
  service.client = { guilds: { cache: new Map([["g1", guild]]) } };
  state.rows = [{ guildId: "g1", stay247: { enabled: true, voiceChannelId: "v1", textChannelId: "t1", enabledBy: "u1", enabledAt } }];
  await service.sweep();
  return send;
}

const urls = (message: any): string[] => message.components[0].toJSON().components.map((button: any) => button.url);

describe("the notice when 24/7 goes off", () => {
  beforeEach(() => {
    vi.stubEnv("TOPGG_TOKEN", "token");
    Object.assign(state, { trial: { endsAt, active: false }, entitled: false, totalPlaytime: 9 * 3600, playingMs: 0 });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("says what the free first day gave, in the server's language, with the two ways on", async () => {
    const send = await sweep();
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0][0];
    expect(message.content).toContain("Puse 9 h de música aquí.");
    expect(message.content).toContain("primer día gratuito");
    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(urls(message)).toEqual([TOPGG_VOTE_URL, PATREON_URL]);
  });

  it("counts the station that is still on", async () => {
    Object.assign(state, { totalPlaytime: 0, playingMs: 23.5 * 3_600_000 });
    expect((await sweep()).mock.calls[0][0].content).toContain("Puse 23 h de música aquí.");
  });

  it("offers both too when a member's vote or Founder ran out, without the first day's hours", async () => {
    state.trial = null;
    const message = (await sweep()).mock.calls[0][0];
    expect(message.content).toContain("ya no tiene Founder");
    expect(message.content).not.toContain("Puse");
    expect(urls(message)).toEqual([TOPGG_VOTE_URL, PATREON_URL]);
  });

  it("says nothing while 24/7 is still paid for", async () => {
    state.entitled = true;
    expect(await sweep()).not.toHaveBeenCalled();
  });
});
