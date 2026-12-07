import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /play, /play_file and /play_spotify go through one pipeline
// (utils/playFlow enqueueFor): these tests run the real pipeline over a
// faked player, settings and Discord.

const settings = vi.hoisted(() => ({ maxQueueSize: 50, embedColor: "#f8aa2a" }));
const spotify = vi.hoisted(() => ({ searchTrack: vi.fn() }));

// The fleet dispatcher pulls in Mongo, Redis and discord.js services this test doesn't need.
vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn(async () => false) }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ isVoiceChannelAllowed: async () => true, getSettings: async () => settings }) }
}));
vi.mock("../../utils/permissions", () => ({
  canUse: vi.fn(async () => ({ ok: true })),
  denialMessage: () => "denied",
  permissionConfigFor: vi.fn(async () => ({}))
}));
vi.mock("../../shared/permissions", async (original) => ({ ...(await original<object>()), isChannelAllowedForInstance: () => true }));
vi.mock("../../utils/audioSettings", () => ({
  getPlaybackSettings: vi.fn(async () => ({ quality: { bitrate: 128, qualityBadge: "128 kbps" }, identity: { displayName: "Bypass" } })),
  getQualityBadge: () => "badge"
}));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn(async () => false) }));
vi.mock("../../services/spotify", () => ({ SpotifyService: { getInstance: () => spotify } }));

import playCommand from "../../commands/play";
import playFile from "../../commands/play_file";
import playSpotify from "../../commands/play_spotify";
import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import { takeRefusal } from "../../services/telemetry/events";

const FILE = { name: "Demo.MP3", url: "https://cdn.discordapp.com/attachments/1/2/Demo.MP3", size: 3 * 1024 * 1024 };
const PLAYLIST = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
const ALBUM = "https://open.spotify.com/album/6i6folBtxKV28WX3msQ4FE";

/** A slash command typed by a member, in a voice channel unless `inVoice` is false. */
function slash(options: Record<string, unknown>, inVoice = true): any {
  const guild: any = { id: "g1", members: { me: { id: "bot", voice: { channel: null } } }, systemChannel: null };
  const voiceChannel = { id: "vc1", name: "Music", guild, bitrate: 64_000, permissionsFor: () => ({ has: () => true }) };
  const user = { id: "u1", username: "ana", bot: false };
  const interaction: any = {
    guild,
    guildId: guild.id,
    user,
    member: { id: user.id, user, voice: { channel: inVoice ? voiceChannel : null } },
    channel: { id: "t1", client: { user: { id: "bot", bot: true } } },
    deferred: false,
    replied: false,
    inCachedGuild: () => true,
    options: {
      getString: (name: string) => options[name] ?? null,
      getAttachment: (name: string) => options[name],
      getBoolean: () => null
    },
    reply: vi.fn(async () => {
      interaction.replied = true;
    }),
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    editReply: vi.fn(async () => undefined)
  };
  return interaction;
}

/** What the player answers for one song that starts now. */
const started = () => ({
  track: { id: "t", title: "Song", author: "Artist", url: "https://youtu.be/abc", duration: "3:20", durationMS: 200_000, thumbnail: null },
  queue: { size: 0, tracks: { size: 0, at: () => undefined }, metadata: { audioBitrate: 128 } },
  searchResult: { tracks: [{}] },
  playlist: null,
  added: 1,
  position: 0
});

const service = DiscordPlayerService.getInstance();
let play: ReturnType<typeof vi.spyOn>;
let getQueue: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(service, "isInitialized").mockReturnValue(true);
  getQueue = vi.spyOn(service, "getQueue").mockReturnValue(null);
  play = vi.spyOn(service, "play").mockResolvedValue(started() as never);
  spotify.searchTrack.mockResolvedValue({ name: "Bohemian Rhapsody", artist: "Queen", durationFormatted: "5:55", albumArt: null });
});
afterEach(() => vi.restoreAllMocks());

const replyOf = (interaction: any) => (interaction.editReply.mock.calls.at(-1) ?? interaction.reply.mock.calls.at(-1))?.[0];

describe.each([
  ["/play", () => slash({ song: "bohemian rhapsody" }), (i: any) => playCommand.execute(i), "bohemian rhapsody"],
  ["/play_file", () => slash({ file: FILE, title: "My demo" }), (i: any) => playFile.execute(i), FILE.url],
  ["/play_spotify", () => slash({ query: "bohemian rhapsody" }), (i: any) => playSpotify.execute(i), "Bohemian Rhapsody Queen"]
] as const)("%s", (_name, typed, run, playedQuery) => {
  it("asks for the song in the member's name, not the bot's", async () => {
    const interaction = typed();

    await run(interaction);

    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0][1]).toBe(playedQuery);
    expect(play.mock.calls[0][5]).toMatchObject({ requestedBy: interaction.user });
  });

  it("is refused while a guess-the-song game runs", async () => {
    getQueue.mockReturnValue({ deleted: false, metadata: { guessGame: true }, tracks: { size: 0 }, size: 0 } as never);
    const interaction = typed();

    await run(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("guess stop");
    expect(takeRefusal(interaction)).toBe("gameRunning");
  });

  it("tells a member outside voice to join a channel, in private, and notes the refusal", async () => {
    const interaction = slash({ song: "bohemian rhapsody", file: FILE, query: "bohemian rhapsody" }, false);

    await run(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBe("notInVoice");
  });

  it("says the queue is full instead of adding to it", async () => {
    getQueue.mockReturnValue({ deleted: false, metadata: {}, tracks: { size: 50 }, size: 50, channel: null } as never);
    const interaction = typed();

    await run(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("50");
    expect(takeRefusal(interaction)).toBe("queueFull");
  });
});

describe("/play", () => {
  it("confirms with the song the player found", async () => {
    const interaction = slash({ song: "bohemian rhapsody" });

    await playCommand.execute(interaction);

    const reply = replyOf(interaction);
    expect(interaction.deferReply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(reply.components[0].toJSON())).toContain("[Song](https://youtu.be/abc)");
  });

  it("says what went wrong when the player fails", async () => {
    play.mockRejectedValue(new Error("Video unavailable"));
    const interaction = slash({ song: "bohemian rhapsody" });

    await playCommand.execute(interaction);

    expect(replyOf(interaction).content).toContain("🚫");
    expect(takeRefusal(interaction)).toBe("error");
  });
});

describe("/play_spotify", () => {
  it("keeps a playlist within what the server's queue still takes", async () => {
    getQueue.mockReturnValue({ deleted: false, metadata: {}, tracks: { size: 45 }, size: 45, channel: null, currentTrack: null } as never);
    const interaction = slash({ query: PLAYLIST });

    await playSpotify.execute(interaction);

    expect(play.mock.calls[0][1]).toBe(PLAYLIST);
    expect(play.mock.calls[0][4]).toBe(5);
    expect(spotify.searchTrack).not.toHaveBeenCalled();
  });

  it("looks words up on Spotify only once the request is accepted", async () => {
    const interaction = slash({ query: "bohemian rhapsody" }, false);

    await playSpotify.execute(interaction);

    expect(spotify.searchTrack).not.toHaveBeenCalled();
  });

  it("says so when Spotify has no such song", async () => {
    spotify.searchTrack.mockResolvedValue(null);
    const interaction = slash({ query: "zzzz qqqq" });

    await playSpotify.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    // In this command's own words: they come with what to try instead.
    expect(replyOf(interaction).content).toContain("zzzz qqqq");
    expect(replyOf(interaction).content).toContain("Spotify link");
    expect(takeRefusal(interaction)).toBe("noResults");
  });

  it("says so when the Spotify lookup itself fails", async () => {
    spotify.searchTrack.mockRejectedValue(new Error("Failed to search Spotify: 500"));
    const interaction = slash({ query: "bohemian rhapsody" });

    await playSpotify.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("Failed to search Spotify");
    expect(takeRefusal(interaction)).toBe("error");
  });

  // The words come back in the answer, and the answer is public.
  it("does not let a refusal mention anyone", async () => {
    spotify.searchTrack.mockResolvedValue(null);
    const interaction = slash({ query: "@everyone <@&222222222222222222> zzzz" });

    await playSpotify.execute(interaction);

    expect(replyOf(interaction).content).toContain("@everyone");
    expect(replyOf(interaction).allowedMentions).toEqual({ parse: [] });
  });

  it("plays a short Spotify link as a link, without looking its address up as words", async () => {
    const interaction = slash({ query: "https://spotify.link/AbCdEf123" });

    await playSpotify.execute(interaction);

    expect(spotify.searchTrack).not.toHaveBeenCalled();
    expect(play.mock.calls[0][1]).toBe("https://spotify.link/AbCdEf123");
  });

  it("says an album's first song is playing now, not where the queue ends", async () => {
    play.mockResolvedValue({
      ...started(),
      queue: { size: 11, tracks: { size: 11, at: () => undefined }, metadata: { audioBitrate: 128 } },
      playlist: { title: "A Night at the Opera", url: ALBUM, thumbnail: null },
      searchResult: { tracks: new Array(12).fill({}) },
      added: 12,
      position: 0
    } as never);
    const interaction = slash({ query: ALBUM });

    await playSpotify.execute(interaction);

    const embed = replyOf(interaction).embeds[0].data;
    expect(embed.title).toContain("Now Playing");
    expect(embed.fields.map((f: { name: string }) => f.name)).not.toContain("Position in Queue");
  });

  it("gives a song from a link its place in the queue, and no link when it has no web address yet", async () => {
    play.mockResolvedValue({
      ...started(),
      track: { ...started().track, url: "ytsearch1:Song Artist" },
      queue: { size: 2, tracks: { size: 2, at: () => undefined }, metadata: { audioBitrate: 128 } },
      position: 2
    } as never);
    const interaction = slash({ query: "https://open.spotify.com/track/4u7EnebtmKWzUH433cf5Qv" });

    await playSpotify.execute(interaction);

    const embed = replyOf(interaction).embeds[0].data;
    expect(embed.title).toContain("Added to Queue");
    expect(embed.description).toBe("**Song**");
    expect(embed.fields).toContainEqual({ name: "Position in Queue", value: "#2", inline: true });
  });

  it("confirms with the song Spotify found", async () => {
    const interaction = slash({ query: "bohemian rhapsody" });

    await playSpotify.execute(interaction);

    const embed = replyOf(interaction).embeds[0].data;
    expect(embed.description).toBe("**Bohemian Rhapsody**");
    expect(embed.fields.map((f: { value: string }) => f.value)).toEqual(expect.arrayContaining(["Queen", "5:55"]));
    expect(embed.footer.text).toContain("ana");
  });
});

describe("/play_file", () => {
  it("names the file, not its address, when the player finds nothing in it", async () => {
    play.mockRejectedValue(new PlayError("noResults"));
    const interaction = slash({ file: FILE });

    await playFile.execute(interaction);

    const { content } = replyOf(interaction);
    expect(content).toContain("Demo.MP3");
    expect(content).not.toContain("cdn.discordapp.com");
  });

  it("confirms with the title the member gave, the format and the size", async () => {
    const interaction = slash({ file: FILE, title: "My demo" });

    await playFile.execute(interaction);

    const embed = replyOf(interaction).embeds[0].data;
    expect(embed.description).toBe("**My demo**");
    expect(embed.fields.map((f: { value: string }) => f.value)).toEqual(expect.arrayContaining([".MP3", "3.00 MB", "3:20"]));
    expect(embed.footer.text).toContain("ana");
  });

  it("refuses a file that is not audio before anything else, and notes why", async () => {
    const interaction = slash({ file: { ...FILE, name: "notes.txt" } });

    await playFile.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBe("invalidFile");
  });

  it("refuses a file over 25 MB, and notes why", async () => {
    const interaction = slash({ file: { ...FILE, size: 30 * 1024 * 1024 } });

    await playFile.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("30.00");
    expect(takeRefusal(interaction)).toBe("fileTooLarge");
  });
});
