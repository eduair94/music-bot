import { afterEach, describe, expect, it, vi } from "vitest";

// No other Bypass instance is playing in the member's channel.
vi.mock("../../services/fleet/dispatcher", async (original) => ({
  ...(await original<typeof import("../../services/fleet/dispatcher")>()),
  servedByOtherInstance: vi.fn(async () => null)
}));
// The server's rules let the member use the controls, unless a test says otherwise.
vi.mock("../../utils/permissions", async (original) => ({
  ...(await original<typeof import("../../utils/permissions")>()),
  canUse: vi.fn(async () => ({ ok: true }))
}));
// No songs to play with: a start that gets through every check ends at "noTracks".
vi.mock("../../services/previewSource", async (original) => ({
  ...(await original<typeof import("../../services/previewSource")>()),
  loadPreviewPool: vi.fn(async () => [])
}));

import { PermissionFlagsBits } from "discord.js";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { servedByOtherInstance } from "../../services/fleet/dispatcher";
import { startGame } from "../../services/guessGame";
import { takeRefusal } from "../../services/telemetry/events";
import { canUse } from "../../utils/permissions";

const allowed = { has: () => true };
const denied = { has: () => false };

/**
 * A member in voice-1, a channel the bot may join, pressing or typing in a
 * channel the bot may write in. `botIn` is the voice channel the bot is in.
 */
function start(guildId: string, botIn: string | null = null): any {
  const me = { voice: { channelId: botIn } };
  return {
    guild: { id: guildId, members: { me } },
    user: { id: "u1" },
    member: { id: "u1", voice: { channelId: "voice-1", channel: { id: "voice-1", joinable: true, userLimit: 0, members: new Map(), permissionsFor: () => allowed } } },
    channel: { isThread: () => false, permissionsFor: () => allowed },
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined)
  };
}

afterEach(() => vi.restoreAllMocks());

/** A song is playing in the server. */
function musicIsPlaying(metadata: Record<string, unknown> = {}): void {
  const service = DiscordPlayerService.getInstance();
  vi.spyOn(service, "getPlayer").mockReturnValue({} as any);
  vi.spyOn(service, "getQueue").mockReturnValue({ deleted: false, metadata, currentTrack: { title: "Song" }, node: { isPlaying: () => true } } as any);
}

const buttonsOf = (interaction: any): string[] =>
  interaction.reply.mock.calls[0][0].components.flatMap((row: any) => row.components.map((button: any) => button.data.custom_id));

describe("startGame refusals", () => {
  it("notes notInVoice so a refused start is not counted as using the game", async () => {
    const interaction: any = {
      guild: { id: "g1" },
      member: { voice: { channel: null } },
      reply: vi.fn(async () => undefined)
    };
    await startGame(interaction, 5, "top", "command");
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBe("notInVoice");
  });

  it("says the channel is full instead of setting a game up that nobody will hear", async () => {
    vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue({} as any);
    vi.spyOn(DiscordPlayerService.getInstance(), "getQueue").mockReturnValue(null);
    const interaction = start("g1");
    Object.assign(interaction.member.voice.channel, { userLimit: 1, members: new Map([["u1", {}]]), permissionsFor: () => ({ has: (flag: unknown) => flag !== PermissionFlagsBits.MoveMembers }) });
    await startGame(interaction, 5, "top", "command");
    expect(takeRefusal(interaction)).toBe("cantJoin");
    expect(interaction.reply.mock.calls[0][0].content).toContain("<#voice-1> is full");
  });

  // Seen in prod: /guess start while a song played, then /stop, then /guess start again.
  it("offers to stop the music when music is what stands in the way", async () => {
    musicIsPlaying();
    const interaction = start("g1", "voice-1");

    await startGame(interaction, 7, "80s", "command");

    expect(takeRefusal(interaction)).toBe("musicPlaying");
    // The game that was asked for, one press away.
    expect(buttonsOf(interaction)).toEqual(["guessplay:stop:80s:7"]);
  });

  // Pressing the button stops the music for everyone: it is offered only
  // when the game would then start, and to someone who may stop the music.
  it("says what else stands in the way first, so the button never stops music for a game that cannot start", async () => {
    musicIsPlaying();
    const noText = start("g1", "voice-1");
    noText.channel.permissionsFor = () => denied;
    const noVoice = start("g1", "voice-1");
    noVoice.member.voice.channel.permissionsFor = () => denied;

    await startGame(noText, 5, "top", "command");
    await startGame(noVoice, 5, "top", "command");

    expect(takeRefusal(noText)).toBe("noChannelAccess");
    expect(takeRefusal(noVoice)).toBe("noVoicePermission");
    expect(noText.reply.mock.calls[0][0].components).toEqual([]);
    expect(noVoice.reply.mock.calls[0][0].components).toEqual([]);
  });

  it("tells a member in another channel that the bot stays where 24/7 keeps it, music or not", async () => {
    musicIsPlaying({ stay247: true });
    const interaction = start("g1", "voice-9");

    await startGame(interaction, 5, "top", "command");

    expect(takeRefusal(interaction)).toBe("otherChannel");
  });

  it("does not offer the button to a member who is not listening with the bot", async () => {
    musicIsPlaying();
    const interaction = start("g1", "voice-9");

    await startGame(interaction, 5, "top", "command");

    expect(takeRefusal(interaction)).toBe("musicPlaying");
    expect(buttonsOf(interaction)).toEqual([]);
  });

  it("does not offer the button to a member the server's rules keep from stopping the music", async () => {
    musicIsPlaying();
    vi.mocked(canUse).mockResolvedValueOnce({ ok: false, reason: "needs_dj", rule: { group: "playback" } } as any);
    const interaction = start("g1", "voice-1");

    await startGame(interaction, 5, "top", "command");

    expect(takeRefusal(interaction)).toBe("musicPlaying");
    expect(buttonsOf(interaction)).toEqual([]);
  });

  it("still answers when the server's rules cannot be read: the refusal, without the button", async () => {
    musicIsPlaying();
    vi.mocked(canUse).mockRejectedValueOnce(new Error("settings unavailable"));
    const interaction = start("g1", "voice-1");

    await startGame(interaction, 5, "top", "command");

    expect(takeRefusal(interaction)).toBe("musicPlaying");
    expect(buttonsOf(interaction)).toEqual([]);
  });

  // "Play again" is on a public card: two members can press it in the same moment.
  it("lets only one of two starts at the same moment through", async () => {
    const service = DiscordPlayerService.getInstance();
    vi.spyOn(service, "getPlayer").mockReturnValue({} as any);
    vi.spyOn(service, "getQueue").mockReturnValue(null as any);
    // Asking the fleet who serves the channel takes a moment for both.
    let answer!: () => void;
    const asked = new Promise<null>((resolve) => (answer = () => resolve(null)));
    vi.mocked(servedByOtherInstance).mockImplementation(() => asked);
    const first = start("g-race");
    const second = start("g-race");

    const both = Promise.all([startGame(first, 5, "top", "again"), startGame(second, 5, "top", "again")]);
    answer();
    await both;

    expect(first.deferReply).toHaveBeenCalledTimes(1);
    expect(second.deferReply).not.toHaveBeenCalled();
    expect(takeRefusal(second)).toBe("alreadyRunning");
    vi.mocked(servedByOtherInstance).mockImplementation(async () => null);
  });
});
