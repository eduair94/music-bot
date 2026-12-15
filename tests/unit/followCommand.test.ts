import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

const state = vi.hoisted(() => ({ presence: false, primary: true }));
const dispatcher = vi.hoisted(() => ({ dispatchFollow: vi.fn() }));
const service = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock("../../utils/instance", async (original) => ({
  ...(await original<object>()),
  get hasPresenceIntent() {
    return state.presence;
  },
  get isPrimary() {
    return state.primary;
  }
}));
vi.mock("../../services/fleet/dispatcher", () => dispatcher);
vi.mock("../../services/follow/service", () => ({ FollowService: { getInstance: () => service } }));

import follow, { followAvailable } from "../../commands/follow";

const ENV = { FLEET_APPLICATION_IDS: process.env.FLEET_APPLICATION_IDS, PRESENCE_INTENT_INSTANCES: process.env.PRESENCE_INTENT_INSTANCES };

function interaction(sub: "start" | "stop", inVoice = true) {
  const i: any = {
    guild: { id: "100000000000000001" },
    channelId: "300000000000000001",
    member: { id: "400000000000000001", voice: { channel: inVoice ? { id: "900000000000000001" } : null } },
    inCachedGuild: () => true,
    options: { getSubcommand: () => sub },
    deferred: false,
    replied: false,
    reply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => {
      i.deferred = true;
    })
  };
  return i;
}

beforeEach(() => {
  state.presence = false;
  state.primary = true;
  dispatcher.dispatchFollow.mockReset().mockResolvedValue(false);
  service.start.mockReset();
  service.stop.mockReset();
  process.env.FLEET_APPLICATION_IDS = ENV.FLEET_APPLICATION_IDS ?? "";
  process.env.PRESENCE_INTENT_INSTANCES = ENV.PRESENCE_INTENT_INSTANCES ?? "";
});

describe("/follow", () => {
  it("registers start and stop with English descriptions", () => {
    const json = follow.data.toJSON() as any;
    expect(json.name).toBe("follow");
    expect(json.description).toBe(en.follow.description);
    expect(json.options.map((o: any) => o.name)).toEqual(["start", "stop"]);
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it("is hidden until some instance can read presences", () => {
    process.env.PRESENCE_INTENT_INSTANCES = "";
    expect(followAvailable()).toBe(false);
    // Listed, but Bypass 2's application isn't configured.
    process.env.PRESENCE_INTENT_INSTANCES = "2";
    process.env.FLEET_APPLICATION_IDS = "";
    expect(followAvailable()).toBe(false);
    process.env.FLEET_APPLICATION_IDS = "2:1575836466141986947";
    expect(followAvailable()).toBe(true);
    // Fleet instances have no slash commands; one with presence answers its bus.
    state.primary = false;
    expect(followAvailable()).toBe(false);
    state.presence = true;
    expect(followAvailable()).toBe(true);
  });

  it("asks the member to join a voice channel first", async () => {
    const i = interaction("start", false);
    await follow.execute(i);
    expect(i.reply.mock.calls[0][0].content).toContain("Join a voice channel first");
    expect(dispatcher.dispatchFollow).not.toHaveBeenCalled();
  });

  it("leaves the reply to the fleet when it handed the follow over", async () => {
    dispatcher.dispatchFollow.mockResolvedValue(true);
    const i = interaction("start");
    await follow.execute(i);
    expect(dispatcher.dispatchFollow).toHaveBeenCalledWith(i, true);
    expect(i.reply).not.toHaveBeenCalled();
    expect(service.start).not.toHaveBeenCalled();
  });

  it("follows here when this instance reads presences", async () => {
    state.presence = true;
    service.start.mockResolvedValue({ ok: true, message: "Listening" });
    const i = interaction("start");
    await follow.execute(i);
    expect(service.start).toHaveBeenCalledWith(expect.objectContaining({ member: i.member, textChannelId: "300000000000000001" }));
    expect(i.editReply.mock.calls[0][0].content).toBe("🎧 Listening");
  });

  it("says nobody is followed when stop has nowhere to go", async () => {
    const i = interaction("stop");
    await follow.execute(i);
    expect(i.reply.mock.calls[0][0].content).toContain(en.follow.notFollowing);
    expect(service.stop).not.toHaveBeenCalled();
  });
});
