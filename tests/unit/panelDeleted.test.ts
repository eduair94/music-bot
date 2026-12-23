import { beforeEach, describe, expect, it, vi } from "vitest";

// Prod 2026-12-23: a member deleted the text channel /play was used in, and
// every later song played with no controls ("Unknown Channel"). Three more
// songs in a day lost theirs because the player message had been deleted
// ("Unknown Message") and only an edit of it was tried.

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ announceNowPlaying: true }) }) }
}));

import { ChannelType } from "discord.js";
import { PlayerPanelService } from "../../services/playerPanel";
import { TelemetryService } from "../../services/telemetry";

const panel = PlayerPanelService.getInstance();
const gone = () => Object.assign(new Error("Unknown Message"), { code: 10008 });

/** A channel that keeps what is sent in it, with the cache's view of messages (a deleted one stays there). */
function channelOf(id: string, type = ChannelType.GuildText) {
  const cached = new Map<string, any>();
  const channel = {
    id,
    type,
    lastMessageId: null as string | null,
    isTextBased: () => true,
    isThread: () => false,
    messages: { fetch: async (messageId: string) => cached.get(messageId) },
    send: vi.fn(async () => {
      const message = { id: `${id}-m${cached.size + 1}`, channelId: id, edit: vi.fn(async () => message), delete: vi.fn(async () => undefined) };
      cached.set(message.id, message);
      channel.lastMessageId = message.id;
      return message;
    }),
    cached
  };
  return channel;
}

function queueIn(guildId: string, text: ReturnType<typeof channelOf>, voice: ReturnType<typeof channelOf>): any {
  const cache = new Map([[text.id, text], [voice.id, voice]]);
  return { guild: { id: guildId, members: { me: null }, channels: { cache } }, metadata: { channel: text }, channel: voice, currentTrack: null, deleted: false, tracks: { size: 0 } };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(panel as any, "render").mockResolvedValue({});
  vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined as never);
});

describe("the player after something was deleted", () => {
  it("moves to the voice channel's chat when its text channel was deleted", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    const queue = queueIn("gone-channel", text, voice);
    await panel.announce(queue);
    expect(text.send).toHaveBeenCalledOnce();

    queue.guild.channels.cache.delete("text");
    await panel.announce(queue);
    expect(text.send).toHaveBeenCalledOnce();
    expect(voice.send).toHaveBeenCalledOnce();
    expect(panel.panelRef("gone-channel")).toEqual({ channelId: "voice", messageId: "voice-m1" });
  });

  it("stays in its text channel while that exists", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    await panel.announce(queueIn("kept-channel", text, voice));
    expect(voice.send).not.toHaveBeenCalled();
  });

  it("is posted again with the next song when its message was deleted", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    const queue = queueIn("gone-message", text, voice);
    await panel.announce(queue);
    text.cached.get("text-m1").edit.mockRejectedValue(gone());

    await panel.announce(queue);
    expect(text.send).toHaveBeenCalledTimes(2);
    expect(panel.panelRef("gone-message")?.messageId).toBe("text-m2");
  });

  it("is not posted for a session that ended meanwhile", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    const queue = queueIn("gone-session", text, voice);
    await panel.announce(queue);
    text.cached.get("text-m1").edit.mockImplementation(async () => {
      queue.deleted = true;
      throw gone();
    });

    await panel.announce(queue);
    expect(text.send).toHaveBeenCalledOnce();
  });

  it("is not edited in vain after a refresh found it deleted", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    const queue = queueIn("gone-refresh", text, voice);
    await panel.announce(queue);
    text.cached.get("text-m1").edit.mockRejectedValue(gone());

    panel.refresh(queue, true);
    await vi.waitFor(() => expect(panel.panelRef("gone-refresh")).toBeNull());
    expect(text.send).toHaveBeenCalledOnce();
  });

  it("keeps the panel when an edit fails for another reason", async () => {
    const [text, voice] = [channelOf("text"), channelOf("voice", ChannelType.GuildVoice)];
    const queue = queueIn("other-error", text, voice);
    await panel.announce(queue);
    const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    text.cached.get("text-m1").edit.mockRejectedValue(Object.assign(new Error("Service Unavailable"), { code: 0 }));

    await panel.announce(queue);
    expect(failed).toHaveBeenCalled();
    expect(text.send).toHaveBeenCalledOnce();
    expect(panel.panelRef("other-error")?.messageId).toBe("text-m1");
  });
});
