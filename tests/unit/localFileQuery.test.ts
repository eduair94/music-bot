import path from "node:path";
import { QueryType } from "discord-player";
import { PermissionFlagsBits } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

// The player opens a path on the bot's own disk for speech it generated
// (/say). What a member types goes to a search, even when the words happen
// to name a file that is there ("package.json", "cookies.txt").

vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({ maxSongDuration: 0 }), isVoiceChannelAllowed: async () => true }) }
}));
vi.mock("../../services/tts", () => ({
  TTS_LANGUAGES: ["Spanish"],
  TTS_SPEAKERS: ["Aiden"],
  ttsService: { isAvailable: () => true, getConfig: async () => null, generateSpeech: async () => ({ url: "/tmp/bypass-tts/speech.mp3" }) }
}));
vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));
vi.mock("../../utils/playFlow", () => ({ listenersElsewhere: () => null }));

import say from "../../commands/say";
import { DiscordPlayerService, isLocalFileQuery } from "../../services/discordPlayer";

const FILE = path.resolve(__dirname, "../../package.json");

describe("a play request for a file on the bot's disk", () => {
  it("is one when the code that made the file says so", () => {
    expect(isLocalFileQuery(FILE, { localFile: true })).toBe(true);
  });

  it("is not one for what a member typed, though it names a file that exists", () => {
    expect(isLocalFileQuery(FILE, {})).toBe(false);
    expect(isLocalFileQuery("package.json", {})).toBe(false);
  });

  it("is not one for a link, a folder or a file that is not there", () => {
    expect(isLocalFileQuery("https://example.com/speech.mp3", { localFile: true })).toBe(false);
    expect(isLocalFileQuery(path.dirname(FILE), { localFile: true })).toBe(false);
    expect(isLocalFileQuery(`${FILE}.missing`, { localFile: true })).toBe(false);
  });
});

describe("where the player looks for a request", () => {
  const service = DiscordPlayerService.getInstance() as unknown as { player: unknown; play: DiscordPlayerService["play"] };
  const voice = { id: "vc1", guild: { id: "g1" } } as never;
  const text = { client: { user: { id: "bot" } } } as never;
  // The search is as far as these go: what matters is where the player was sent.
  const search = vi.fn(async (_query: string, _options: { searchEngine: string }) => {
    throw new Error("no further");
  });

  /** The engine the player searched `query` with. */
  async function engineFor(query: string, options: Parameters<DiscordPlayerService["play"]>[5] = {}) {
    service.player = { extractors: { store: { size: 1 } }, nodes: { get: () => null }, search };
    await service.play(voice, query, text, 128, 100, options).catch(() => undefined);
    return search.mock.calls.at(-1)?.[1].searchEngine;
  }

  afterEach(() => {
    service.player = null;
    search.mockClear();
  });

  it("is YouTube for what a member typed, though it names a file that exists", async () => {
    expect(await engineFor(FILE)).toBe(QueryType.YOUTUBE_SEARCH);
  });

  it("is the file for speech the bot generated", async () => {
    expect(await engineFor(FILE, { localFile: true })).toBe(QueryType.FILE);
  });
});

describe("/say", () => {
  afterEach(() => vi.restoreAllMocks());

  async function speak(userLimit: number) {
    const player = DiscordPlayerService.getInstance();
    vi.spyOn(player, "isInitialized").mockReturnValue(true);
    const play = vi.spyOn(player, "play").mockResolvedValue({} as never);
    const permissions = { has: (flag: bigint) => flag !== PermissionFlagsBits.MoveMembers };
    const interaction = {
      options: { getString: (name: string) => (name === "text" ? "hola" : null) },
      member: { voice: { channel: { id: "vc1", userLimit, members: new Map([["u1", {}]]), permissionsFor: () => permissions } } },
      user: { id: "u1" },
      guild: { id: "g1", members: { me: { id: "bot" } } },
      channel: {},
      reply: vi.fn(async () => undefined),
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    };

    await say.execute(interaction as never);
    return { play, interaction };
  }

  it("tells the player its speech is a file the bot made", async () => {
    const { play } = await speak(0);
    expect(play.mock.calls[0][1]).toBe("/tmp/bypass-tts/speech.mp3");
    expect(play.mock.calls[0][5]).toMatchObject({ localFile: true });
  });

  it("makes no speech for a full channel, and says so", async () => {
    const { play, interaction } = await speak(1);
    expect(play).not.toHaveBeenCalled();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("<#vc1> is full"), ephemeral: true }));
  });
});
