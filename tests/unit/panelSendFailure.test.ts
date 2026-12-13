import { afterEach, describe, expect, it, vi } from "vitest";

// Prod 2026-12-12: the only song of the day started, then the player panel
// failed with "DiscordAPIError[50001]: Missing Access" and nothing but the
// container log knew (logs are lost on every deploy). A failed panel post is
// now an error event with Discord's code and the kind of channel.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ announceNowPlaying: true }) }) }
}));

import { ChannelType } from "discord.js";
import { PlayerPanelService } from "../../services/playerPanel";
import { TelemetryService } from "../../services/telemetry";
import { panelErrorEvent } from "../../services/telemetry/events";

describe("panelErrorEvent", () => {
  it("names Discord's message, its code and the channel kind", () => {
    const error = Object.assign(new Error("Missing Access"), { code: 50001 });
    const ev = panelErrorEvent({ error, channel: "GuildVoice", guildId: "g1", now: new Date(0) });
    expect(ev).toMatchObject({ kind: "error", scope: "player", guildId: "g1", message: "panel: Missing Access (50001) in GuildVoice" });
  });

  it("works without a code", () => {
    expect(panelErrorEvent({ error: new Error("socket hang up"), channel: "GuildText", guildId: "g1" }).message).toBe("panel: socket hang up in GuildText");
  });
});

describe("posting the player panel", () => {
  const panel = PlayerPanelService.getInstance();

  afterEach(() => vi.restoreAllMocks());

  function queueIn(channel: unknown): any {
    return { guild: { id: "g1", members: { me: null } }, metadata: { channel }, currentTrack: null, tracks: { size: 0 } };
  }

  it("records a refused post as an error event", async () => {
    const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined as never);
    vi.spyOn(panel as any, "render").mockResolvedValue({});
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = Object.assign(new Error("Missing Access"), { code: 50001 });
    const channel = { type: ChannelType.GuildVoice, send: vi.fn(async () => Promise.reject(refused)) };

    await panel.announce(queueIn(channel));

    expect(channel.send).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: "error", guildId: "g1", message: "panel: Missing Access (50001) in GuildVoice" }));
  });

  it("records nothing when the post works", async () => {
    const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined as never);
    vi.spyOn(panel as any, "render").mockResolvedValue({});
    const channel = { type: ChannelType.GuildText, send: vi.fn(async () => ({ id: "m1", channelId: "c1" })) };

    await panel.announce(queueIn(channel));

    expect(channel.send).toHaveBeenCalledOnce();
    expect(record).not.toHaveBeenCalled();
  });
});
