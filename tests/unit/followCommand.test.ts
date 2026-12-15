import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

const state = vi.hoisted(() => ({ primary: true }));
const dispatcher = vi.hoisted(() => ({ dispatchFollow: vi.fn() }));
vi.mock("../../utils/instance", async (original) => ({
  ...(await original<object>()),
  get isPrimary() {
    return state.primary;
  }
}));
vi.mock("../../services/fleet/dispatcher", () => dispatcher);

import follow, { followAvailable } from "../../commands/follow";

const ENV = { FLEET_APPLICATION_IDS: process.env.FLEET_APPLICATION_IDS, PRESENCE_INTENT_INSTANCES: process.env.PRESENCE_INTENT_INSTANCES };

beforeEach(() => {
  state.primary = true;
  dispatcher.dispatchFollow.mockReset().mockResolvedValue(undefined);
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

  it("is shown on the primary only once a configured fleet instance reads presences", () => {
    process.env.PRESENCE_INTENT_INSTANCES = "";
    expect(followAvailable()).toBe(false);
    // Listed, but Bypass 2's application isn't configured.
    process.env.PRESENCE_INTENT_INSTANCES = "2";
    process.env.FLEET_APPLICATION_IDS = "";
    expect(followAvailable()).toBe(false);
    process.env.FLEET_APPLICATION_IDS = "2:1575836466141986947";
    expect(followAvailable()).toBe(true);
    // The primary listed alone does not count: it never asks for presences.
    process.env.PRESENCE_INTENT_INSTANCES = "1";
    expect(followAvailable()).toBe(false);
    // Private bots and fleet instances have no /follow of their own.
    process.env.PRESENCE_INTENT_INSTANCES = "2";
    state.primary = false;
    expect(followAvailable()).toBe(false);
  });

  it("hands start and stop to the fleet", async () => {
    const i: any = { inCachedGuild: () => true, options: { getSubcommand: () => "start" } };
    await follow.execute(i);
    expect(dispatcher.dispatchFollow).toHaveBeenCalledWith(i, true);
    i.options.getSubcommand = () => "stop";
    await follow.execute(i);
    expect(dispatcher.dispatchFollow).toHaveBeenLastCalledWith(i, false);
  });
});
