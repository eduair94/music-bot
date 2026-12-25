import { QueueRepeatMode } from "discord-player";
import { MessageFlags } from "discord.js";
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
  permissionConfigFor: vi.fn(async () => ({})),
  gate: vi.fn(async () => true),
  isRequesterOf: () => false
}));
vi.mock("../../shared/permissions", async (original) => ({ ...(await original<object>()), isChannelAllowedForInstance: () => true }));
vi.mock("../../utils/audioSettings", () => ({
  getPlaybackSettings: vi.fn(async () => ({ quality: { bitrate: 128, qualityBadge: "128 kbps" }, identity: { displayName: "Bypass" } })),
  getQualityBadge: () => "badge"
}));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn(async () => false), premiumFeaturesOf: vi.fn(async () => new Set()) }));
vi.mock("../../services/spotify", () => ({ SpotifyService: { getInstance: () => spotify } }));

import playCommand from "../../commands/play";
import playFile from "../../commands/play_file";
import playSpotify from "../../commands/play_spotify";
import playNow from "../../commands/playnow";
import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import { dispatchPlay } from "../../services/fleet/dispatcher";
import { takeRefusal, takeRefusalQuery, takeWait } from "../../services/telemetry/events";
import { memberJoinedVoice } from "../../services/voiceJoin";
import { JOIN_WAIT_MS, runPlay } from "../../utils/playFlow";
import { hasPremiumFeature, premiumFeaturesOf } from "../../utils/premiumCheck";

const FILE = { name: "Demo.MP3", url: "https://cdn.discordapp.com/attachments/1/2/Demo.MP3", size: 3 * 1024 * 1024 };
const PLAYLIST = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";
const ALBUM = "https://open.spotify.com/album/6i6folBtxKV28WX3msQ4FE";

/**
 * A slash command typed by a member, in a voice channel unless `inVoice` is
 * false: then `joinVoice()` puts them in one (`joinVoice(false)` without
 * Discord sending the event for it).
 */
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
    // As discord.js does: a reply that was only deferred counts as replied once it is edited.
    editReply: vi.fn(async () => {
      interaction.replied = true;
    }),
    joinVoice: (seen = true) => {
      interaction.member.voice.channel = voiceChannel;
      if (seen) memberJoinedVoice(guild.id, user.id);
    }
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
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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

  it("waits for a member outside voice to join a channel, then plays what they asked for", async () => {
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody", file: FILE, query: "bohemian rhapsody" }, false);

    const running = run(interaction);
    await vi.advanceTimersByTimeAsync(40_000);

    // Told what to do, in private; the player has not been asked for anything.
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(interaction.reply.mock.calls[0][0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(interaction.reply.mock.calls[0][0].content).toContain(`${JOIN_WAIT_MS / 60_000} minutes`);
    expect(play).not.toHaveBeenCalled();

    interaction.joinVoice();
    await running;

    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0][1]).toBe(playedQuery);
    expect(play.mock.calls[0][5]).toMatchObject({ requestedBy: interaction.user });
    // The confirmation takes the notice's place, its text included.
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(replyOf(interaction)).toMatchObject({ content: null });
    expect(takeRefusal(interaction)).toBeUndefined();
    expect(takeWait(interaction)).toBe(40_000);
  });

  // 7 of 18 waits ran out at the 3 minutes it used to be; three of those servers had music 1 to 4 minutes later.
  it("still plays for a member who takes minutes to join", async () => {
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody", file: FILE, query: "bohemian rhapsody" }, false);

    const running = run(interaction);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(play).not.toHaveBeenCalled();
    interaction.joinVoice();
    await running;

    expect(play).toHaveBeenCalledOnce();
    expect(takeRefusal(interaction)).toBeUndefined();
  });

  it("gives up on a member who does not join in time, and notes the refusal", async () => {
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody", file: FILE, query: "bohemian rhapsody" }, false);

    const running = run(interaction);
    await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
    await running;

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("join a voice channel first");
    expect(takeRefusal(interaction)).toBe("notInVoice");
    expect(takeWait(interaction)).toBe(JOIN_WAIT_MS);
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

  // 12-04..12-10: a `noResults` in 3 of 9 new servers, and the reply was a dead end.
  it("says what to type instead when a search finds nothing", async () => {
    play.mockRejectedValue(new PlayError("noResults"));
    const interaction = slash({ song: "bierosaufus tbs" });

    await playCommand.execute(interaction);

    const { content } = replyOf(interaction);
    expect(content).toContain("Nothing found for `bierosaufus tbs`.");
    expect(content).toContain("\n-# 💡 Try the artist and the song name together");
    expect(takeRefusal(interaction)).toBe("noResults");
  });

  it("says which links work when a link finds nothing", async () => {
    play.mockResolvedValue(null as never);
    const interaction = slash({ song: "https://tidal.com/browse/track/3135556" });

    await playCommand.execute(interaction);

    const { content } = replyOf(interaction);
    expect(content).toContain("tidal.com");
    expect(content).toContain("\n-# 💡 That link may be private, removed or from a site Bypass can't play.");
    expect(takeRefusal(interaction)).toBe("noResults");
  });

  // 12-13/12-14: two of the three newest servers were refused `cantJoin` on their
  // first /play and had to find the fix themselves; the reply now says how.
  it("says how to let the bot in when it can't join the channel, and notes what it lacked", async () => {
    const interaction = slash({ song: "bohemian rhapsody" });
    const granted = new Set([1024n]); // View Channel only
    interaction.member.voice.channel.permissionsFor = () => ({ has: (flag: bigint) => granted.has(flag) });

    await playCommand.execute(interaction);

    const { content } = replyOf(interaction);
    expect(play).not.toHaveBeenCalled();
    expect(content).toContain("I can't join <#vc1>");
    expect(content).toContain("\n-# 💡 To fix it: open the voice channel's settings → Permissions");
    expect(takeRefusal(interaction)).toBe("cantJoin");
    expect(takeRefusalQuery(interaction)).toBe("Connect,Speak");
  });

  it("says what went wrong when the player fails", async () => {
    play.mockRejectedValue(new Error("Video unavailable"));
    const interaction = slash({ song: "bohemian rhapsody" });

    await playCommand.execute(interaction);

    expect(replyOf(interaction).content).toContain("🚫");
    expect(takeRefusal(interaction)).toBe("error");
  });

  // Someone told to join a channel often types the command again before they do.
  it("plays once the song a member outside voice asked for twice", async () => {
    vi.useFakeTimers();
    const first = slash({ song: "bohemian rhapsody" }, false);
    const second = slash({ song: "bohemian rhapsody" }, false);

    const firstRun = playCommand.execute(first);
    await vi.advanceTimersByTimeAsync(20_000);
    const secondRun = playCommand.execute(second);
    await firstRun;

    expect(replyOf(first).content).toContain("join a voice channel first");
    expect(takeRefusal(first)).toBe("askedAgain");
    expect(takeWait(first)).toBe(20_000);

    second.joinVoice();
    await secondRun;

    expect(play).toHaveBeenCalledTimes(1);
    expect(takeRefusal(second)).toBeUndefined();
  });

  it("plays it once as well when they join while the second notice is on its way", async () => {
    vi.useFakeTimers();
    const first = slash({ song: "bohemian rhapsody" }, false);
    const second = slash({ song: "bohemian rhapsody" }, false);
    second.reply.mockImplementation(async () => {
      second.replied = true;
      await Promise.resolve();
      second.joinVoice();
    });

    const firstRun = playCommand.execute(first);
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all([firstRun, playCommand.execute(second)]);

    expect(play).toHaveBeenCalledTimes(1);
    expect(takeRefusal(first)).toBe("askedAgain");
    expect(takeRefusal(second)).toBeUndefined();
  });

  // After the bot reconnects, Discord hands over who is in voice without an event per member.
  it("goes on when the time runs out and the member is in a channel after all", async () => {
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody" }, false);

    const running = playCommand.execute(interaction);
    await vi.advanceTimersByTimeAsync(60_000);
    interaction.joinVoice(false);
    await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
    await running;

    expect(play).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBeUndefined();
  });

  it("lets a fleet refusal take the notice's place after a wait, and follow any other reply", async () => {
    vi.useFakeTimers();
    const waited = slash({ song: "bohemian rhapsody" }, false);
    const running = playCommand.execute(waited);
    await vi.advanceTimersByTimeAsync(5_000);
    waited.joinVoice();
    await running;

    await playCommand.execute(slash({ song: "bohemian rhapsody" }));

    const requests = vi.mocked(dispatchPlay).mock.calls.map(([request]) => request as { overNotice?: boolean });
    expect(requests.map((request) => request.overNotice)).toEqual([true, false]);
  });

  it("leaves a request the fleet took after the wait to the fleet", async () => {
    vi.useFakeTimers();
    vi.mocked(dispatchPlay).mockResolvedValueOnce(true);
    const interaction = slash({ song: "bohemian rhapsody" }, false);

    const running = playCommand.execute(interaction);
    await vi.advanceTimersByTimeAsync(5_000);
    interaction.joinVoice();
    await running;

    expect(play).not.toHaveBeenCalled();
    expect(interaction.editReply).not.toHaveBeenCalled();
  });

  // A collection's songs are routed by its caller, which answers a member outside voice itself.
  it("does not wait for a request its caller routed", async () => {
    const interaction = slash({ song: "bohemian rhapsody" }, false);

    await runPlay({ interaction, query: "bohemian rhapsody", local: true });

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("join a voice channel first");
    expect(takeWait(interaction)).toBe(0);
  });

  // A search pick, a command that answered before asking for the song: the notice cannot be its first answer.
  it("does not wait behind an answer that is already there: the request is refused at once", async () => {
    const interaction = slash({ song: "bohemian rhapsody" }, false);
    interaction.deferred = true;

    await playCommand.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("join a voice channel first");
    expect(takeRefusal(interaction)).toBe("notInVoice");
    expect(takeWait(interaction)).toBe(0);
  });

  it("goes on at once when the member joined while the notice was on its way", async () => {
    const interaction = slash({ song: "bohemian rhapsody" }, false);
    interaction.reply.mockImplementation(async () => {
      interaction.replied = true;
      interaction.joinVoice();
    });

    await playCommand.execute(interaction);

    expect(play).toHaveBeenCalledTimes(1);
  });

  it("refuses without waiting when the notice could not be sent and the member is not in voice", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const interaction = slash({ song: "bohemian rhapsody" }, false);
    interaction.reply.mockRejectedValue(new Error("Unknown interaction"));

    await playCommand.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(takeRefusal(interaction)).toBe("notInVoice");
    expect(takeWait(interaction)).toBe(0);
  });
});

describe("/playnow", () => {
  it("cuts off what plays when the member is in a voice channel, not what played when they typed", async () => {
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody" }, false);

    const running = playNow.execute(interaction);
    await vi.advanceTimersByTimeAsync(30_000);
    // Someone started music while the member was on their way.
    const skip = vi.fn();
    const live = {
      deleted: false,
      metadata: { audioBitrate: 128 },
      tracks: { size: 0, at: () => undefined },
      size: 0,
      channel: null,
      currentTrack: { requestedBy: null },
      // Its song is on repeat: it would start over instead of making way.
      repeatMode: QueueRepeatMode.TRACK,
      setRepeatMode: vi.fn(),
      node: { skip, isPaused: () => false }
    };
    getQueue.mockReturnValue(live as never);
    play.mockResolvedValue({ ...started(), queue: live, position: 1 } as never);
    interaction.joinVoice();
    await running;

    expect(play).toHaveBeenCalledTimes(1);
    expect(live.setRepeatMode).toHaveBeenCalledWith(QueueRepeatMode.OFF);
    expect(skip).toHaveBeenCalledTimes(1);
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

  it("does not look anything up on Spotify for a request it refuses", async () => {
    getQueue.mockReturnValue({ deleted: false, metadata: { guessGame: true }, tracks: { size: 0 }, size: 0 } as never);
    const interaction = slash({ query: "bohemian rhapsody" });

    await playSpotify.execute(interaction);

    expect(spotify.searchTrack).not.toHaveBeenCalled();
  });

  it("looks words up on Spotify once the member is in a voice channel, and does not count the wait as load time", async () => {
    vi.useFakeTimers();
    const interaction = slash({ query: "bohemian rhapsody" }, false);

    const running = playSpotify.execute(interaction);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(spotify.searchTrack).not.toHaveBeenCalled();

    interaction.joinVoice();
    await running;

    expect(spotify.searchTrack).toHaveBeenCalledTimes(1);
    expect(replyOf(interaction).embeds[0].data.fields).toContainEqual({ name: "Load Time", value: "0ms", inline: true });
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
    expect(takeRefusalQuery(interaction)).toBe("zzzz qqqq");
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
    // Other words or a link are no answer for an uploaded file.
    expect(content).not.toContain("💡");
    // The file's name is kept, never its (signed) address.
    expect(takeRefusalQuery(interaction)).toBe("Demo.MP3");
  });

  it("confirms with the title the member gave, the format and the size", async () => {
    const interaction = slash({ file: FILE, title: "My demo" });

    await playFile.execute(interaction);

    const embed = replyOf(interaction).embeds[0].data;
    expect(embed.description).toBe("**My demo**");
    expect(embed.fields.map((f: { value: string }) => f.value)).toEqual(expect.arrayContaining([".MP3", "3.00 MB", "3:20"]));
    expect(embed.footer.text).toContain("ana");
  });

  it("does not count the wait for the member to join voice as load time", async () => {
    vi.useFakeTimers();
    const interaction = slash({ file: FILE }, false);

    const running = playFile.execute(interaction);
    await vi.advanceTimersByTimeAsync(40_000);
    interaction.joinVoice();
    await running;

    expect(replyOf(interaction).embeds[0].data.fields).toContainEqual({ name: "Load Time", value: "0ms", inline: true });
  });

  it("refuses a file that is not audio before anything else, and notes why", async () => {
    const interaction = slash({ file: { ...FILE, name: "notes.txt", contentType: "text/plain; charset=utf-8" } });

    await playFile.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBe("invalidFile");
    // What kind of file it was, never its name.
    expect(takeRefusalQuery(interaction)).toBe(".txt text/plain; charset=utf-8");
  });

  // 2026-12-11: a new server's first command was /play_file, refused by name;
  // it never played. FFmpeg plays the sound of a video.
  it.each([
    ["clip.MP4", undefined],
    ["voice memo.mov", "video/quicktime"],
    ["recording", "audio/ogg"],
    ["stream.bin", "video/mp4"]
  ])("plays the sound of %s (%s)", async (name, contentType) => {
    const interaction = slash({ file: { ...FILE, name, url: `https://cdn.discordapp.com/attachments/1/2/${encodeURIComponent(name)}`, contentType } });

    await playFile.execute(interaction);

    expect(play).toHaveBeenCalledTimes(1);
    expect(takeRefusal(interaction)).toBeUndefined();
  });

  it("refuses a file over 25 MB, and notes why", async () => {
    const interaction = slash({ file: { ...FILE, size: 30 * 1024 * 1024 } });

    await playFile.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(replyOf(interaction).content).toContain("30.00");
    expect(takeRefusal(interaction)).toBe("fileTooLarge");
  });
});

describe("queue room and the Founder perks", () => {
  const perks = vi.mocked(premiumFeaturesOf);
  const founder = () => perks.mockImplementation(async (_user, features) => new Set(features.filter((f) => f === "priority_queue" || f === "bigger_queue")));
  const liveQueue = (size: number) =>
    ({ deleted: false, metadata: {}, tracks: { size }, size, channel: null, currentTrack: { id: "now" } }) as never;
  afterEach(() => {
    settings.maxQueueSize = 50;
    perks.mockImplementation(async () => new Set());
  });

  it("reads the member's perks once per add", async () => {
    founder();
    await playCommand.execute(slash({ song: "bohemian rhapsody" }));
    expect(perks).toHaveBeenCalledTimes(1);
    expect(perks.mock.calls[0][1]).toEqual(expect.arrayContaining(["bigger_queue", "longer_songs", "priority_queue"]));
    expect(hasPremiumFeature).not.toHaveBeenCalled();
  });

  it("asks the player to queue a Founder's song ahead of the plain ones", async () => {
    founder();
    await playCommand.execute(slash({ song: "bohemian rhapsody" }));
    expect(play.mock.calls[0][5]).toMatchObject({ priority: true });
  });

  it("queues a member's song in the plain line without the perk", async () => {
    await playCommand.execute(slash({ song: "bohemian rhapsody" }));
    expect(play.mock.calls[0][5]).toMatchObject({ priority: false });
  });

  it("tells a member at a full queue how to make room: the admins' setting and the Founder limit", async () => {
    settings.maxQueueSize = 500;
    getQueue.mockReturnValue(liveQueue(500));
    const interaction = slash({ song: "bohemian rhapsody" });

    await playCommand.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    const text = replyOf(interaction).content;
    expect(text).toContain("The queue is full (500 songs).");
    expect(text).toContain("`/settings queue`");
    expect(text).toContain("up to 1000 songs");
    expect(text).toContain("Founders can fill it to 1000 songs.");
    expect(takeRefusal(interaction)).toBe("queueFull");
  });

  it("does not offer Founder room where admins set a short queue, nor a raise at the highest limit", async () => {
    getQueue.mockReturnValue(liveQueue(50));
    const short = slash({ song: "x" });
    await playCommand.execute(short);
    expect(replyOf(short).content).not.toContain("Founders");

    settings.maxQueueSize = 1000;
    getQueue.mockReturnValue(liveQueue(1000));
    const highest = slash({ song: "x" });
    await playCommand.execute(highest);
    expect(replyOf(highest).content).not.toContain("/settings queue");
  });

  it("lets a Founder add past the server's default limit, up to the Founder one", async () => {
    founder();
    settings.maxQueueSize = 500;
    getQueue.mockReturnValue(liveQueue(500));

    await playCommand.execute(slash({ song: "bohemian rhapsody" }));

    expect(play).toHaveBeenCalledTimes(1);
    // The room left under 1000 is what a playlist may fill.
    expect(play.mock.calls[0][4]).toBe(500);
  });

  it("says how much of a playlist fit when the queue filled up", async () => {
    play.mockResolvedValue({
      ...started(),
      playlist: { title: "Big list", url: "https://youtube.com/playlist?list=x", thumbnail: null },
      added: 3,
      position: 48,
      overflow: { total: 10 }
    } as never);
    const interaction = slash({ song: "https://youtube.com/playlist?list=x" });

    await playCommand.execute(interaction);

    expect(JSON.stringify(replyOf(interaction).components[0].toJSON())).toContain("Added 3 of 10 songs: the queue is full (50 songs).");
  });

  it("says the rest did not fit when the source did not say how many songs it had", async () => {
    play.mockResolvedValue({ ...started(), playlist: { title: "Mix", url: "https://x", thumbnail: null }, added: 5, position: 2, overflow: { total: null } } as never);
    const interaction = slash({ song: "https://open.spotify.com/playlist/1" });

    await playCommand.execute(interaction);

    expect(JSON.stringify(replyOf(interaction).components[0].toJSON())).toContain("Added 5 songs; the rest didn't fit: the queue is full (50 songs).");
  });
});
