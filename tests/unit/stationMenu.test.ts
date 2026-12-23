import { beforeEach, describe, expect, it, vi } from "vitest";

// Prod 2026-12-23: a 291-member server's first command was /247; the bot sat
// in its channel for five hours, silent, and was sent away without a song.
// 36 of the /join and /247 uses in 14 days brought the bot in with nothing to
// play, and 7 activation reminders got 1 song. A genre menu on those messages
// starts the music in one pick.

vi.mock("../../utils/playFlow", async (original) => ({
  ...(await original<object>()),
  runPlay: vi.fn(async () => null)
}));
const noteFeatureUse = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../services/tips/featureUse", async (original) => ({ ...(await original<object>()), noteFeatureUse }));
const settings = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => settings.current }) }
}));

import "../../commands/radio";
import en from "../../locales/en.json";
import { TelemetryService } from "../../services/telemetry";
import { noteRefusal } from "../../services/telemetry/events";
import { joinedReply, stationMenuRow } from "../../services/stationMenu";
import { buildActivationNudge, buildReturnNudge } from "../../services/growth/activation";
import { buildWelcome } from "../../services/welcome";
import { RADIO_STATIONS, STATION_IDS } from "../../services/radioLogic";
import { getComponentHandler } from "../../structs/componentRouter";
import { runPlay } from "../../utils/playFlow";

const menuIn = (container: { toJSON(): unknown }) =>
  (container.toJSON() as any).components
    .filter((c: any) => c.type === 1)
    .flatMap((r: any) => r.components)
    .find((c: any) => c.type === 3);

describe("the station menu", () => {
  it("offers every genre station, by name", () => {
    const menu = (stationMenuRow("join").toJSON() as any).components[0];
    expect(menu.custom_id).toBe("radio:station:join");
    expect(menu.placeholder).toBe(en.radio.menuPlaceholder);
    expect(menu.options.map((o: any) => o.value)).toEqual(STATION_IDS);
    expect(menu.options[0].label).toBe(en.radio.station.pop);
    // Discord takes 25 options at most.
    expect(menu.options.length).toBeLessThanOrEqual(25);
  });

  it("is on the welcome card and on both reminders", () => {
    expect(menuIn(buildWelcome("Bypass")).custom_id).toBe("radio:station:welcome");
    expect(menuIn(buildActivationNudge()).custom_id).toBe("radio:station:nudge");
    expect(menuIn(buildReturnNudge("a song")).custom_id).toBe("radio:station:return");
  });
});

describe("the reply of /join and /247", () => {
  const queue = (over: object = {}) => ({ deleted: false, currentTrack: null, tracks: { size: 0 }, ...over }) as any;

  it("says how to start the music when there is nothing to play", () => {
    for (const silent of [queue(), queue({ deleted: true, currentTrack: {} }), null]) {
      const reply = joinedReply("Joined", silent, "247") as any;
      expect(reply.content.startsWith("Joined\n")).toBe(true);
      expect(reply.content).toContain("/play");
      expect(reply.content).not.toContain("{play}");
      expect(reply.components).toHaveLength(1);
    }
  });

  it("is the line alone when music plays or waits", () => {
    expect(joinedReply("Joined", queue({ currentTrack: {} }), "join")).toEqual({ content: "Joined" });
    expect(joinedReply("Joined", queue({ tracks: { size: 2 } }), "join")).toEqual({ content: "Joined" });
  });
});

describe("picking a station", () => {
  const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined as never);

  beforeEach(() => {
    vi.clearAllMocks();
    settings.current = {};
  });

  function pick(value: string) {
    const interaction = {
      guildId: "g1",
      guild: { id: "g1", name: "Server", memberCount: 5 },
      channelId: "c1",
      channel: { isThread: () => false },
      user: { id: "u1" },
      member: { id: "u1", permissions: { has: () => false } },
      values: [value],
      isStringSelectMenu: () => true,
      inCachedGuild: () => true,
      reply: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined)
    };
    const found = getComponentHandler("radio:station:247")!;
    return { interaction, run: () => found.handler(interaction as any, found.args) };
  }

  it("plays a song of that style as a station, and records where the pick came from", async () => {
    const { interaction, run } = pick("jazz");
    await run();
    expect(runPlay).toHaveBeenCalledOnce();
    const request = vi.mocked(runPlay).mock.calls[0][0];
    expect(request.interaction).toBe(interaction);
    expect(RADIO_STATIONS.jazz.seeds).toContain(request.query);
    expect(request.radio).toMatchObject({ kind: "station", label: "jazz", startedBy: "u1" });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: "command", command: "radio", subcommand: "menu:247", ok: true, guildId: "g1", userId: "u1" }));
    // The radio tip is not for a server that uses the menu.
    expect(noteFeatureUse).toHaveBeenCalledWith(interaction.guild, "radio");
  });

  it("records why a pick started nothing", async () => {
    const { run } = pick("jazz");
    vi.mocked(runPlay).mockImplementationOnce(async ({ interaction }) => {
      noteRefusal(interaction, "notInVoice");
      return null;
    });
    await run();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ command: "radio", subcommand: "menu:247", refused: "notInVoice" }));
    expect(noteFeatureUse).not.toHaveBeenCalled();
  });

  it.each([
    ["the command is disabled", { disabledCommands: ["radio"] }],
    ["the channel is not one for the bot", { allowedTextChannels: ["other"] }],
    ["the member is blacklisted", { blacklistedUsers: ["u1"] }]
  ])("answers to the server's rules for /radio: %s", async (_name, rules) => {
    settings.current = rules;
    const { interaction, run } = pick("jazz");
    await run();
    expect(runPlay).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ refused: "serverRule" }));
  });

  it.each(["polka", "constructor", "__proto__"])("refuses a value that is no station: %s", async (value) => {
    const { interaction, run } = pick(value);
    await run();
    expect(runPlay).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledOnce();
  });

  it("records a failure and lets the router answer it", async () => {
    vi.mocked(runPlay).mockRejectedValueOnce(new Error("boom"));
    await expect(pick("jazz").run()).rejects.toThrow("boom");
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ command: "radio", ok: false, error: "boom" }));
  });
});
