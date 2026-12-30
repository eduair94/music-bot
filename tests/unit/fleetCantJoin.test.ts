import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

// Prod 2026-12-30: a member in a private channel asked for music and Bypass 2 was sent; it could
// not enter, and the answer read "I can't get into #___hidden___" (Discord does not tell a bot the
// name of a channel it may not view). They tried three times in three minutes.

const fleet = vi.hoisted(() => ({ answer: {} as any }));
vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true, INSTANCE_NAME: "Bypass 2" }));
vi.mock("../../shared/fleet", async (original) => ({
  ...(await original<object>()),
  fleetEnabled: () => true,
  chooseInstance: () => ({ kind: "instance", instance: 2 }),
  configuredInstances: () => [{ instance: 2, name: "Bypass 2", applicationId: "222", premium: false }]
}));
vi.mock("../../shared/services/redis", async (original) => ({ ...(await original<object>()), isRedisAvailable: async () => false }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));
vi.mock("../../services/fleet/bus", () => ({ sendToInstance: vi.fn(async () => fleet.answer) }));

import { BotCommand } from "../../models/BotCommand";
import { DashboardSyncService } from "../../services/dashboardSync";
import { dispatchPlay, handStay247 } from "../../services/fleet/dispatcher";
import { takeRefusal, takeRefusalQuery } from "../../services/telemetry/events";

const WHERE = "<#voiceB>";
let interaction: any;

beforeEach(() => {
  const guild = {
    id: "g1",
    members: { me: { voice: { channelId: null } }, cache: { has: () => true } },
    voiceStates: { cache: { get: () => undefined } },
    channels: { cache: { get: () => null } }
  };
  interaction = {
    guild,
    guildId: "g1",
    channelId: "c1",
    channel: null,
    user: { id: "u1", username: "ana" },
    member: { voice: { channel: { id: "voiceB" }, channelId: "voiceB" } },
    deferred: true,
    replied: false,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
});
const said = () => interaction.editReply.mock.calls.at(-1)[0].content as string;

describe("a helper bot that can't enter the member's channel", () => {
  const hidden = { status: "failed", message: "🔒 #___hidden___", data: { missing: ["View Channel", "Connect"] } };

  it("is answered with the channel and the bot to let in, and noted as refused", async () => {
    fleet.answer = hidden;
    expect(await dispatchPlay({ interaction, query: "song" })).toBe(true);
    expect(said()).not.toContain("hidden");
    expect(said()).toContain("**Bypass 2**");
    expect(said()).toContain(`I can't get into ${WHERE}: I'm missing View Channel, Connect there.`);
    // The bot to add in the channel's permissions is the helper, not the main one.
    expect(said()).toContain("add <@222> (or its role)");
    expect([takeRefusal(interaction), takeRefusalQuery(interaction)]).toEqual(["cantJoin", "View Channel,Connect"]);
  });

  it("says a full channel is full, with no permissions to change", async () => {
    fleet.answer = { ...hidden, data: { missing: ["Full"] } };
    await dispatchPlay({ interaction, query: "song" });
    expect(said()).toContain(en.play.channelFull.replace("{channel}", WHERE));
    expect(said()).not.toContain("<@222>");
  });

  it("is worded the same for /247", async () => {
    fleet.answer = hidden;
    await handStay247(interaction, 2, true);
    expect(said()).toContain(WHERE);
    expect(said()).not.toContain("hidden");
    expect([takeRefusal(interaction), takeRefusalQuery(interaction)]).toEqual(["cantJoin", "View Channel,Connect"]);
  });

  it.each([
    ["another refusal", { status: "failed", message: "Nothing found" }],
    ["a bot that still runs an older version", { status: "failed", message: "Nothing found", data: null }],
    ["a play that went well", { status: "completed", message: "Nothing found", data: { position: 0 } }]
  ])("leaves the words of %s alone", async (_what, answer) => {
    fleet.answer = answer;
    await dispatchPlay({ interaction, query: "song" });
    expect(said()).toContain("Nothing found");
    expect(takeRefusal(interaction)).toBeUndefined();
  });
});

describe("what the helper bot writes for the dashboard", () => {
  const service = DashboardSyncService.getInstance() as any;

  function join(name: string) {
    const channel = { id: "voiceB", name, isVoiceBased: () => true, userLimit: 0, permissionsFor: (who: any) => ({ has: () => who.id === "u1" }) };
    const guild = { id: "g1", members: { me: { id: "bot", voice: {} }, fetch: async () => ({ id: "u1", voice: { channel } }) }, channels: { cache: { get: () => channel } } };
    service.playerService = { getQueue: () => null };
    return service.busJoin({ userId: "123456789012345678", params: { voiceChannelId: "voiceB" } }, guild);
  }

  it("names no channel it was not told the name of, says how to fix it and which permissions it lacks", async () => {
    const outcome = await join("___hidden___");
    expect(outcome).toMatchObject({ ok: false, refused: "cantJoin", data: { missing: ["View Channel", "Connect", "Speak"] } });
    expect(outcome.message).not.toContain("hidden");
    expect(outcome.message).toContain("add Bypass 2 (or its role)");
    expect((await join("Lounge")).message).toContain("#Lounge");
  });

  it("reaches the primary: a failed command keeps its data", async () => {
    const update = vi.spyOn(BotCommand, "updateOne").mockResolvedValue({} as never);
    service.client = { guilds: { cache: { get: () => ({ id: "g1" }) } } };
    service.claim = async () => true;
    service.runCommand = async () => ({ ok: false, message: "no", data: { missing: ["Connect"] } });
    await service.executeCommand({ _id: "c1", guildId: "g1", command: "join", params: { locale: "en" }, status: "processing" });
    expect(update.mock.calls.at(-1)?.[1]).toMatchObject({ status: "failed", data: { missing: ["Connect"] } });
    update.mockRestore();
  });
});
