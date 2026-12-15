import { beforeEach, describe, expect, it, vi } from "vitest";

// The primary has no Presence Intent (Discord reviews it for bots in 100+
// servers), Bypass 2 has it: /follow typed in the primary must run on
// Bypass 2, or tell the member how to add it.

const BYPASS2 = "1575836466141986947";
vi.hoisted(() => {
  process.env.FLEET_APPLICATION_IDS = "2:1575836466141986947";
  process.env.PRESENCE_INTENT_INSTANCES = "2";
});

const bus = vi.hoisted(() => ({ sendToInstance: vi.fn() }));
const marker = vi.hoisted(() => ({ readFollowMarker: vi.fn() }));
vi.mock("../../services/fleet/bus", () => bus);
vi.mock("../../services/follow/marker", () => marker);
vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/services/redis", async (original) => ({ ...(await original<object>()), isRedisAvailable: async () => false }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getQueue: () => null }) },
  isGuessGameQueue: () => false
}));

import { dispatchFollow } from "../../services/fleet/dispatcher";

const VOICE = "900000000000000001";

function interaction({ bypass2In = null as string | null, primaryIn = null as string | null, manager = true } = {}) {
  const voiceStates = new Map<string, { channelId: string }>();
  if (bypass2In) voiceStates.set(BYPASS2, { channelId: bypass2In });
  const guild = {
    id: "100000000000000001",
    members: {
      me: { voice: { channelId: primaryIn, channel: primaryIn ? { id: primaryIn, members: { filter: () => ({ size: 1 }) } } : null } },
      cache: { has: () => false },
      fetch: async () => {
        throw new Error("not a member");
      }
    },
    voiceStates: { cache: voiceStates },
    channels: { cache: { get: () => null } }
  };
  return {
    guild,
    guildId: guild.id,
    channelId: "300000000000000001",
    user: { id: "400000000000000001", username: "alice" },
    member: { voice: { channel: { id: VOICE }, channelId: VOICE } },
    memberPermissions: { has: () => manager },
    deferred: false,
    replied: false,
    reply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
    deferReply: vi.fn(async function (this: { deferred: boolean }) {
      this.deferred = true;
    })
  };
}

const sent = (i: ReturnType<typeof interaction>) => {
  const body = (i.reply.mock.calls[0] ?? i.editReply.mock.calls[0] ?? i.followUp.mock.calls[0])?.[0] as any;
  return { content: body?.content as string, buttons: (body?.components ?? []).flatMap((row: any) => row.toJSON().components) };
};

beforeEach(() => {
  bus.sendToInstance.mockReset();
  marker.readFollowMarker.mockReset();
});

describe("/follow on a primary without the Presence Intent", () => {
  it("offers to add Bypass 2 when no bot that reads Spotify is in the server", async () => {
    const i = interaction();
    await dispatchFollow(i as any, true);
    const { content, buttons } = sent(i);
    expect(content).toContain("Listen along needs **Bypass 2** in this server");
    expect(buttons[0].url).toContain(`client_id=${BYPASS2}`);
    expect(bus.sendToInstance).not.toHaveBeenCalled();
  });

  it("asks non-managers to get someone who can add it", async () => {
    const i = interaction({ manager: false });
    await dispatchFollow(i as any, true);
    expect(sent(i).content).toContain("Ask someone with Manage Server");
  });

  it("hands the follow to Bypass 2 with the member who typed it", async () => {
    bus.sendToInstance.mockResolvedValue({ status: "completed", message: "Bypass 2 is listening along with your Spotify" });
    const i = interaction({ bypass2In: "900000000000000009" });
    await dispatchFollow(i as any, true);
    expect(bus.sendToInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        instance: 2,
        command: "follow",
        params: expect.objectContaining({ enabled: true, voiceChannelId: VOICE, textChannelId: "300000000000000001" }),
        user: { id: "400000000000000001", username: "alice" }
      })
    );
    expect(i.editReply.mock.calls[0][0].content).toContain("**Bypass 2** · Bypass 2 is listening along");
  });

  it("won't put a second bot in a channel the primary is playing in", async () => {
    const i = interaction({ primaryIn: VOICE, bypass2In: "900000000000000009" });
    await dispatchFollow(i as any, true);
    expect(sent(i).content).toContain("**Bypass** is in your voice channel and can't see Spotify activity");
    expect(bus.sendToInstance).not.toHaveBeenCalled();
  });

  it("sends stop to the instance that follows in this server", async () => {
    marker.readFollowMarker.mockResolvedValue({ instance: 2, userId: "400000000000000001", voiceChannelId: VOICE });
    bus.sendToInstance.mockResolvedValue({ status: "completed", message: "Stopped" });
    const i = interaction();
    await dispatchFollow(i as any, false);
    expect(bus.sendToInstance).toHaveBeenCalledWith(expect.objectContaining({ instance: 2, command: "follow", params: expect.objectContaining({ enabled: false }) }));
  });

  it("without a marker, sends stop to every bot that reads Spotify and is in voice here", async () => {
    marker.readFollowMarker.mockResolvedValue(null);
    bus.sendToInstance.mockResolvedValue({ status: "completed", message: "Stopped listening along with you." });
    const i = interaction({ bypass2In: "900000000000000009" });
    await dispatchFollow(i as any, false);
    expect(bus.sendToInstance).toHaveBeenCalledWith(expect.objectContaining({ instance: 2, params: expect.objectContaining({ enabled: false }) }));
    expect(i.editReply.mock.calls[0][0].content).toContain("Stopped listening along");
  });

  it("says nobody is followed when no such bot is in voice", async () => {
    marker.readFollowMarker.mockResolvedValue(null);
    const i = interaction();
    await dispatchFollow(i as any, false);
    expect(bus.sendToInstance).not.toHaveBeenCalled();
    expect(sent(i).content).toContain("Nobody is being listened along with");
  });
});
