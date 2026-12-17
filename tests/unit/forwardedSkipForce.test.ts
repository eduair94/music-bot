import { beforeEach, describe, expect, it, vi } from "vitest";

// /skip force typed in the primary while Bypass 2 plays in the member's
// channel: the DJ rule decides (as in commands/skip.ts), and `force` reaches
// Bypass 2 so a song on loop is moved on from.

const BYPASS2 = "1575836466141986947";
vi.hoisted(() => {
  process.env.FLEET_APPLICATION_IDS = "2:1575836466141986947";
});

const bus = vi.hoisted(() => ({ sendToInstance: vi.fn() }));
const permissions = vi.hoisted(() => ({ djVerdict: vi.fn(), forwardedCommandGate: vi.fn() }));
vi.mock("../../services/fleet/bus", () => bus);
vi.mock("../../utils/permissions", async (original) => ({ ...(await original<object>()), ...permissions }));
vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/services/redis", async (original) => ({
  ...(await original<object>()),
  isRedisAvailable: async () => false,
  getInstancePlaybackState: async () => ({ currentTrack: { title: "Song", requestedBy: { id: "someone-else" } }, queue: [] })
}));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getQueue: () => null }) },
  isGuessGameQueue: () => false
}));
vi.mock("../../utils/actionLog", () => ({ logAction: vi.fn(async () => undefined) }));

import { forwardSlash } from "../../services/fleet/dispatcher";

const VOICE = "900000000000000001";

function interaction(force: boolean | null) {
  const guild = {
    id: "100000000000000001",
    members: { me: { voice: { channelId: null } }, cache: { has: () => true } },
    voiceStates: { cache: new Map([[BYPASS2, { channelId: VOICE }]]) },
    channels: { cache: { get: () => null } }
  };
  const channel = { id: VOICE, members: { filter: () => ({ size: 2 }) } };
  return {
    guild,
    guildId: guild.id,
    commandName: "skip",
    options: { getBoolean: (name: string) => (name === "force" ? force : null) },
    isChatInputCommand: () => true,
    inCachedGuild: () => true,
    user: { id: "400000000000000001", username: "alice" },
    member: { voice: { channel, channelId: VOICE } },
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

const answer = (i: ReturnType<typeof interaction>) =>
  ((i.reply.mock.calls[0] ?? i.editReply.mock.calls[0]) as any)?.[0]?.content as string | undefined;

beforeEach(() => {
  bus.sendToInstance.mockReset().mockResolvedValue({ status: "completed", message: "Skipped Song." });
  permissions.djVerdict.mockReset();
  permissions.forwardedCommandGate.mockReset().mockResolvedValue(null);
});

describe("/skip force forwarded to a fleet instance", () => {
  it("a DJ's forced skip reaches the instance with force set, past the skip rule", async () => {
    permissions.djVerdict.mockResolvedValue({ ok: true });
    const i = interaction(true);
    expect(await forwardSlash(i as any)).toBe(true);
    expect(permissions.forwardedCommandGate).not.toHaveBeenCalled();
    expect(bus.sendToInstance).toHaveBeenCalledWith(expect.objectContaining({ instance: 2, command: "skip", params: expect.objectContaining({ force: true }) }));
  });

  it("refuses a forced skip from a member who is not a DJ, without touching the instance", async () => {
    permissions.djVerdict.mockResolvedValue({ ok: false });
    const i = interaction(true);
    expect(await forwardSlash(i as any)).toBe(true);
    expect(bus.sendToInstance).not.toHaveBeenCalled();
    expect(answer(i)).toContain("Only DJs and server admins can force a skip");
  });

  it("a plain /skip still answers to the skip rule and sends no force", async () => {
    const i = interaction(null);
    expect(await forwardSlash(i as any)).toBe(true);
    expect(permissions.djVerdict).not.toHaveBeenCalled();
    expect(permissions.forwardedCommandGate).toHaveBeenCalled();
    const sent = bus.sendToInstance.mock.calls[0]?.[0];
    expect(sent?.command).toBe("skip");
    expect(sent?.params?.force).toBeUndefined();
  });
});
