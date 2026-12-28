import { beforeEach, describe, expect, it, vi } from "vitest";

// Prod 2026-12-23: /247 used in the chat of a voice channel kept no text
// channel (only GuildText counted), so the songs played there afterwards had
// no player card and the 24/7 notices had nowhere to go.

const m = vi.hoisted(() => ({ enable: vi.fn(async () => undefined) }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({}) }) }
}));
vi.mock("../../services/stay247", () => ({ Stay247Service: { getInstance: () => ({ enable: m.enable, disable: vi.fn() }) } }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: async () => true, requirePremiumFeature: async () => true }));
vi.mock("../../services/discordPlayer", async (original) => ({
  ...(await original<object>()),
  DiscordPlayerService: { getInstance: () => ({ getQueue: () => null }) }
}));

import { ChannelType, PermissionFlagsBits } from "discord.js";
import stay247 from "../../commands/247";
import { DashboardSyncService } from "../../services/dashboardSync";

const voice = { id: "v1", type: ChannelType.GuildVoice, userLimit: 0, members: new Map(), permissionsFor: () => ({ has: () => true }), isThread: () => false, isVoiceBased: () => true };

function use(channel: object, voiceChannel: object = voice) {
  const interaction: any = {
    guildId: "g1",
    guild: { id: "g1", members: { me: { voice: { channel: null } } } },
    user: { id: "u1" },
    member: { id: "u1", voice: { channel: voiceChannel, channelId: "v1" } },
    options: { getBoolean: () => true },
    channel,
    inCachedGuild: () => true,
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (body: object) => body)
  };
  return stay247.execute(interaction).then(() => interaction);
}

beforeEach(() => vi.clearAllMocks());

describe("where the player of /247 goes", () => {
  it("is the voice channel's chat when the command was used there", async () => {
    await use(voice);
    expect(m.enable).toHaveBeenCalledWith(expect.anything(), voice, voice, "u1");
  });

  it("is the text channel the command was used in", async () => {
    const text = { id: "t1", type: ChannelType.GuildText, isThread: () => false };
    await use(text);
    expect(m.enable).toHaveBeenCalledWith(expect.anything(), voice, text, "u1");
  });

  it("is no thread: threads are archived and the session outlives them", async () => {
    await use({ id: "th1", type: ChannelType.PublicThread, isThread: () => true });
    expect(m.enable).toHaveBeenCalledWith(expect.anything(), voice, null, "u1");
  });

  it("offers the stations, as the bot sits there in silence", async () => {
    const interaction = await use(voice);
    expect(interaction.editReply.mock.calls[0][0].components).toHaveLength(1);
  });
});

describe("24/7 in a channel the bot can't get into", () => {
  // Joining never fails: the member read "24/7 is on in #music" with the bot outside.
  const full = { ...voice, name: "music", userLimit: 1, members: new Map([["u1", {}]]), permissionsFor: () => ({ has: (flag: bigint) => flag !== PermissionFlagsBits.MoveMembers }) };

  it("is refused with the reason, and not saved", async () => {
    const interaction = await use(voice, full);
    expect(interaction.reply.mock.calls[0][0].content).toContain("<#v1> is full");
    expect(m.enable).not.toHaveBeenCalled();
  });

  it("is refused from the website too", async () => {
    const guild = { id: "g1", members: { me: { id: "bot" }, fetch: async () => ({ id: "123456789012345678" }) }, channels: { cache: { get: () => full } } };
    const outcome = await (DashboardSyncService.getInstance() as any).busStay247({ userId: "123456789012345678", params: { enabled: true, voiceChannelId: "v1" } }, guild);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("is full");
    expect(m.enable).not.toHaveBeenCalled();
  });
});

describe("where the player goes when another bot of the fleet plays", () => {
  const channelIn = (channel: object) => {
    const guild = { id: "g1", systemChannelId: null, members: { me: { id: "bot" } }, channels: { cache: { get: () => channel } } };
    return (DashboardSyncService.getInstance() as any).panelChannel(guild, "asked-here");
  };
  const open = { isTextBased: () => true, isThread: () => false, permissionsFor: () => ({ has: () => true }) };

  it("is the voice channel's chat the song was asked for in", async () => {
    const chat = { ...open, type: ChannelType.GuildVoice };
    expect(await channelIn(chat)).toBe(chat);
  });

  it("is not a thread, nor a channel the bot may not post in", async () => {
    expect(await channelIn({ ...open, isThread: () => true })).toBeNull();
    expect(await channelIn({ ...open, permissionsFor: () => ({ has: () => false }) })).toBeNull();
  });
});
