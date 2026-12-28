import { QueueRepeatMode } from "discord-player";
import { ChannelType, MessageFlags, PermissionFlagsBits } from "discord.js";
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
import { takeRefusal, takeRefusalQuery, takeWait, takeWaitReason } from "../../services/telemetry/events";
import { memberJoinedVoice, voiceAccessChanged } from "../../services/voiceJoin";
import { dispatchAfterWait, JOIN_WAIT_MS, playsHere, runPlay } from "../../utils/playFlow";
import { gate } from "../../utils/permissions";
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
    createdTimestamp: Date.now(),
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
    vi.useFakeTimers();
    const interaction = slash({ song: "bohemian rhapsody" });
    const granted = new Set([1024n]); // View Channel only
    interaction.member.voice.channel.permissionsFor = () => ({ has: (flag: bigint) => granted.has(flag) });

    const running = playCommand.execute(interaction);
    await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
    await running;

    const { content } = replyOf(interaction);
    expect(play).not.toHaveBeenCalled();
    expect(content).toContain("I can't get into <#vc1>: I'm missing Connect, Speak there.");
    expect(content).toContain("\n-# 💡 To fix it: open the voice channel's settings → Permissions");
    expect(takeRefusal(interaction)).toBe("cantJoin");
    expect(takeRefusalQuery(interaction)).toBe("Connect,Speak");
  });

  // 12-26: a 199-member server came back for a second session, was refused three times in a
  // private channel ("I need Connect and Speak": it was View Channel) and had played nothing two hours later.
  describe("in a voice channel the bot can't see", () => {
    const VIEW = 1024n;
    const flagsOf = (flags: bigint | bigint[]) => [flags].flat();
    /** A voice channel of the server; `bot` / `members` = whether they may enter it, `people` = how many are in it. */
    const channelIn = (guild: any, id: string, rawPosition: number, { bot = true, members = true, userLimit = 0, people = 0 } = {}) => {
      const channel: any = {
        id, name: id, guild, bitrate: 64_000, rawPosition, type: ChannelType.GuildVoice, userLimit, members: { size: people, has: () => false }, bot,
        permissionsFor: (who: any) => ({ has: (flags: any) => (who.id === "bot" ? channel.bot : members) || !flagsOf(flags).includes(VIEW) })
      };
      guild.channels.cache.set(id, channel);
      return channel;
    };
    function inPrivateChannel() {
      vi.useFakeTimers();
      const interaction = slash({ song: "bohemian rhapsody" });
      const { guild, member } = interaction;
      guild.channels = { cache: new Map() };
      guild.afkChannelId = "afk";
      const closed = (member.voice.channel = channelIn(guild, "private", 0, { bot: false }));
      return { interaction, guild, member, closed };
    }

    it("names what is missing and the channels to go to, in private", async () => {
      const { interaction, guild } = inPrivateChannel();
      channelIn(guild, "late", 9);
      channelIn(guild, "music", 2);
      channelIn(guild, "general", 1);
      channelIn(guild, "chill", 3);
      channelIn(guild, "afk", 1);
      channelIn(guild, "staff", 1, { members: false });
      channelIn(guild, "alsoPrivate", 1, { bot: false });
      channelIn(guild, "full", 1, { userLimit: 2, people: 2 });

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(0);

      const [notice] = interaction.reply.mock.calls[0];
      expect(notice.flags).toBe(MessageFlags.Ephemeral);
      expect(notice.content).toContain("I can't get into <#private>: I'm missing View Channel there.");
      expect(notice.content).toContain("Join <#general> · <#music> · <#chill> and the music starts by itself.");
      expect(notice.content).toContain("add <@bot> and allow View Channel.");
      expect(play).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
      await running;
    });

    // 12-27: a 612-member server's /play hung 122 s with no music: Discord never answers a bot that joins a full channel.
    describe("or that is full", () => {
      function inFullChannel(moveMembers = false) {
        const { interaction, guild, member } = inPrivateChannel();
        const full = (member.voice.channel = channelIn(guild, "duo", 0, { userLimit: 2, people: 2 }));
        full.permissionsFor = () => ({ has: (flags: any) => moveMembers || !flagsOf(flags).includes(PermissionFlagsBits.MoveMembers) });
        return { interaction, guild, full };
      }

      it("says so at once, with a channel that has room, and plays when somebody leaves", async () => {
        const { interaction, guild, full } = inFullChannel();
        channelIn(guild, "music", 1);
        const running = playCommand.execute(interaction);
        await vi.advanceTimersByTimeAsync(0);

        const { content } = interaction.reply.mock.calls[0][0];
        expect(content).toContain("<#duo> is full and I can't get in.");
        expect(content).toContain("Join <#music> and the music starts by itself.");
        expect(content).not.toContain("Permissions →");
        expect(play).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(8_000);
        full.members.size = 1;
        voiceAccessChanged("g1");
        await running;
        expect(play).toHaveBeenCalledTimes(1);
        expect(play.mock.calls[0][0]).toBe(full);
      });

      it("gives up after the wait, and notes why", async () => {
        const { interaction } = inFullChannel();
        const running = playCommand.execute(interaction);
        await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
        await running;

        expect(play).not.toHaveBeenCalled();
        expect(replyOf(interaction).content).toContain("is full");
        expect(replyOf(interaction).content).not.toContain("💡");
        expect(takeRefusal(interaction)).toBe("cantJoin");
        expect(takeRefusalQuery(interaction)).toBe("Full");
      });

      it("is no obstacle with Move Members, or when the bot is one of the people in it", async () => {
        const allowed = inFullChannel(true);
        await playCommand.execute(allowed.interaction);
        expect(play).toHaveBeenCalledTimes(1);

        const inside = inFullChannel();
        inside.full.members.has = (id: string) => id === "bot";
        await playCommand.execute(inside.interaction);
        expect(play).toHaveBeenCalledTimes(2);
      });
    });

    it("plays by itself once the member moves to a channel it can enter", async () => {
      const { interaction, guild, member } = inPrivateChannel();
      const music = channelIn(guild, "music", 1);
      const other = channelIn(guild, "alsoPrivate", 2, { bot: false });

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(5_000);
      member.voice.channel = other;
      memberJoinedVoice("g1", "u1");
      await vi.advanceTimersByTimeAsync(0);
      expect(play).not.toHaveBeenCalled();

      member.voice.channel = music;
      memberJoinedVoice("g1", "u1");
      await running;

      expect(play).toHaveBeenCalledTimes(1);
      expect(play.mock.calls[0][0]).toBe(music);
      expect(replyOf(interaction)).toMatchObject({ content: null });
      expect(takeRefusal(interaction)).toBeUndefined();
      expect(takeWait(interaction)).toBe(5_000);
      expect(takeWaitReason(interaction)).toBe("channel");
    });

    it("plays by itself once the channel lets the bot in", async () => {
      const { interaction, closed } = inPrivateChannel();

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(60_000);
      closed.bot = true;
      voiceAccessChanged("g1");
      await running;

      expect(play).toHaveBeenCalledTimes(1);
      expect(play.mock.calls[0][0]).toBe(closed);
    });

    it("/playnow asks about the song that plays when they get there, not when they typed", async () => {
      const { interaction, guild, member } = inPrivateChannel();
      const music = channelIn(guild, "music", 1);
      const running = playNow.execute(interaction);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(gate).not.toHaveBeenCalled();

      // Others started music there meanwhile, and the member may not skip it.
      getQueue.mockReturnValue({ deleted: false, metadata: {}, tracks: { size: 0 }, size: 0, currentTrack: { requestedBy: null } } as never);
      vi.mocked(gate).mockResolvedValueOnce(false);
      interaction.deleteReply = vi.fn(async () => undefined);
      member.voice.channel = music;
      memberJoinedVoice("g1", "u1");
      await running;

      expect(gate).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();
      expect(interaction.deleteReply).toHaveBeenCalledTimes(1); // the "starts by itself" notice
    });

    it("does not follow them into the AFK channel", async () => {
      const { interaction, guild, member } = inPrivateChannel();
      const afk = channelIn(guild, "afk", 5);

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(60_000);
      member.voice.channel = afk;
      memberJoinedVoice("g1", "u1");
      await vi.advanceTimersByTimeAsync(JOIN_WAIT_MS);
      await running;

      expect(play).not.toHaveBeenCalled();
      expect(takeRefusal(interaction)).toBe("cantJoin");
    });

    it("forgets the song when they ask for another one that never waits", async () => {
      const { interaction, closed } = inPrivateChannel();
      const newer = slash({ song: "another one" });
      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(20_000);
      vi.mocked(dispatchPlay).mockResolvedValueOnce(true); // another bot of the fleet plays it

      await playCommand.execute(newer);
      closed.bot = true;
      voiceAccessChanged("g1");
      await running;

      expect(play).not.toHaveBeenCalled();
      expect(takeRefusal(interaction)).toBe("askedAgain");
    });

    // An AI list takes a while to write; meanwhile the member asks for a song.
    it("keeps the newest request waiting when an older one gets to the fleet late", async () => {
      const { interaction: newer, closed } = inPrivateChannel();
      const older = slash({ prompt: "rock" });
      older.createdTimestamp = newer.createdTimestamp - 10_000;

      const running = playCommand.execute(newer);
      await vi.advanceTimersByTimeAsync(5_000);
      await dispatchAfterWait({ interaction: older, query: "first song of the list" });
      closed.bot = true;
      voiceAccessChanged("g1");
      await running;

      expect(play).toHaveBeenCalledTimes(1);
      expect(takeRefusal(newer)).toBeUndefined();
    });

    it("stops waiting while Discord still takes the answer", async () => {
      const { interaction, member, closed } = inPrivateChannel();
      member.voice.channel = null;

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      member.voice.channel = closed;
      memberJoinedVoice("g1", "u1");
      await vi.advanceTimersByTimeAsync(0);
      expect(replyOf(interaction).content).toContain("5 minutes");
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await running;

      expect(replyOf(interaction).content).toContain("I can't get into <#private>");
      expect(takeRefusal(interaction)).toBe("cantJoin");
    });

    it.each(["they moved", "the channel lets the bot in"])("asks the fleet again once %s", async (how) => {
      const { interaction, guild, member, closed } = inPrivateChannel();
      const music = channelIn(guild, "music", 1);
      vi.mocked(dispatchPlay).mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(0);
      if (how === "they moved") {
        member.voice.channel = music;
        memberJoinedVoice("g1", "u1");
      } else {
        closed.bot = true;
        voiceAccessChanged("g1");
      }
      await running;

      expect(dispatchPlay).toHaveBeenCalledTimes(2);
      expect(play).not.toHaveBeenCalled();
    });

    it("plays once a song asked for twice", async () => {
      const { interaction, closed } = inPrivateChannel();
      const again = slash({ song: "bohemian rhapsody" });
      again.guild = interaction.guild;
      again.member = interaction.member;

      const first = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(20_000);
      const second = playCommand.execute(again);
      await first;
      expect(takeRefusal(interaction)).toBe("askedAgain");

      closed.bot = true;
      voiceAccessChanged("g1");
      await second;
      expect(play).toHaveBeenCalledTimes(1);
    });

    it("tells a member who joins one from outside voice the same way", async () => {
      const { interaction, guild, member, closed } = inPrivateChannel();
      channelIn(guild, "music", 1);
      member.voice.channel = null;

      const running = playCommand.execute(interaction);
      await vi.advanceTimersByTimeAsync(0);
      expect(interaction.reply.mock.calls[0][0].content).toContain("You're not in a voice channel yet");
      member.voice.channel = closed;
      memberJoinedVoice("g1", "u1");
      await vi.advanceTimersByTimeAsync(0);
      expect(replyOf(interaction).content).toContain("Join <#music> and the music starts by itself.");

      closed.bot = true;
      voiceAccessChanged("g1");
      await running;
      expect(play).toHaveBeenCalledTimes(1);
    });
  });

  // 12-25: answered at 3.3 and 3.5 s; "The application did not respond", so the member typed
  // both again, and the song and a 16-song playlist were queued twice.
  it("does not play a request Discord already told the member had failed", async () => {
    const interaction = slash({ song: "bohemian rhapsody" });
    interaction.deferReply.mockRejectedValue(Object.assign(new Error("Unknown interaction"), { code: 10062 }));

    await playCommand.execute(interaction);

    expect(play).not.toHaveBeenCalled();
    expect(takeRefusal(interaction)).toBe("late");
  });

  it("still plays when the answer fails for another reason", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const interaction = slash({ song: "bohemian rhapsody" });
    interaction.deferReply.mockRejectedValue(new Error("socket hang up"));

    await playCommand.execute(interaction);

    expect(play).toHaveBeenCalledTimes(1);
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

describe("/play over autoplay", () => {
  /** An autoplay song playing, and the member's song just added behind it. */
  const overAutoplay = () => {
    const answer = started();
    const skip = vi.fn();
    const queue = {
      deleted: false,
      guild: { id: "g1" },
      metadata: { audioBitrate: 128, autoplay: true },
      tracks: { size: 1, at: () => answer.track, toArray: () => [answer.track] },
      size: 1,
      currentTrack: { id: "p", metadata: { autoplay: true } },
      repeatMode: QueueRepeatMode.OFF,
      isTransitioning: () => false,
      node: { skip, isPlaying: () => true, isPaused: () => false, tasksQueue: { size: 0 } }
    };
    play.mockResolvedValue({ ...answer, queue, position: 1 } as never);
    return skip;
  };

  it("starts the member's song at once and says it is playing", async () => {
    const skip = overAutoplay();
    const interaction = slash({ song: "bohemian rhapsody" });

    await playCommand.execute(interaction);

    expect(skip).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(replyOf(interaction).components[0].toJSON())).toContain("Now playing");
  });

  it("asks the same of another bot of the fleet, for /play and not for what waits its turn here", async () => {
    vi.mocked(dispatchPlay).mockClear().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true);

    await playCommand.execute(slash({ song: "bohemian rhapsody" }));
    await runPlay({ interaction: slash({}), query: "bohemian rhapsody", next: true });
    await playsHere({ interaction: slash({}), query: "https://cdn.discordapp.com/song.mp3" });

    expect(vi.mocked(dispatchPlay).mock.calls.map(([request]) => request.overAutoplay)).toEqual([true, false, false]);
  });

  it.each([{ next: true }, { local: true }, { radio: true }])("leaves what plays to a request with its own rules: %o", async (own) => {
    const skip = overAutoplay();

    await runPlay({ interaction: slash({}), query: "bohemian rhapsody", ...own });

    expect(play).toHaveBeenCalledTimes(1);
    expect(skip).not.toHaveBeenCalled();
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
