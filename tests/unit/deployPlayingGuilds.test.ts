import { createRequire } from "module";
import { describe, expect, it } from "vitest";
import { BOT_APPLICATION_ID } from "../../shared/links";
import { configuredInstances } from "../../shared/fleet";

// The deploy pipes this plain script into a bot container; required here, it
// only hands over its pure parts.
const { humanActivityFilter, fleetBotIds, TRACK_EVENTS } = createRequire(import.meta.url)("../../scripts/deploy/playing-guilds.js") as {
  humanActivityFilter: (since: Date, botIds: string[]) => Record<string, any>;
  fleetBotIds: (fn: typeof configuredInstances, env: Record<string, string | undefined>) => string[];
  TRACK_EVENTS: string[];
};

describe("deploy: who is listening", () => {
  it("takes every fleet bot id, the primary included", () => {
    const env = { FLEET_APPLICATION_IDS: "2:111111111111111111,3:222222222222222222,4:333333333333333333" };
    expect(fleetBotIds(configuredInstances, env)).toEqual([BOT_APPLICATION_ID, "111111111111111111", "222222222222222222", "333333333333333333"]);
  });

  it("counts commands and songs a person asked for, never the bots' own (autoplay, resumed picks)", () => {
    const since = new Date("2026-12-19T12:00:00Z");
    const filter = humanActivityFilter(since, ["1", "2"]);
    expect(filter.ts).toEqual({ $gte: since });
    expect(filter.guildId).toEqual({ $type: "string" });
    expect(filter.$or).toEqual([
      { kind: "command" },
      { kind: "track", event: { $in: TRACK_EVENTS }, requestedById: { $type: "string", $nin: ["1", "2"] } }
    ]);
    expect(TRACK_EVENTS).toEqual(["start", "finish", "skip", "resume"]);
  });
});
