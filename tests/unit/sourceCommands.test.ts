import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /station and /podcast build a station or podcast query and hand it to the
// one play pipeline (utils/playFlow runPlay): these tests run that pipeline
// over a faked player, settings and Discord, and the autocompletes over
// faked directories.

const settings = vi.hoisted(() => ({ maxQueueSize: 50, embedColor: "#f8aa2a" }));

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

import podcastCommand from "../../commands/podcast";
import stationCommand from "../../commands/station";
import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import { podcastDirectory, type Show } from "../../services/podcasts/directory";
import type { Episode } from "../../services/podcasts/feed";
import { radioBrowser, type Station } from "../../services/stations/radioBrowser";
import { takeRefusal } from "../../services/telemetry/events";

const UUID = "ef07dbb2-1176-4b09-bb87-9e841300c3cf";

function slash(options: Record<string, unknown>): any {
  const guild: any = { id: "g1", members: { me: { id: "bot", voice: { channel: null } } }, systemChannel: null };
  const voiceChannel = { id: "vc1", name: "Music", guild, bitrate: 64_000, permissionsFor: () => ({ has: () => true }) };
  const user = { id: "u1", username: "ana", bot: false };
  const interaction: any = {
    guild,
    guildId: guild.id,
    user,
    member: { id: user.id, user, voice: { channel: voiceChannel } },
    channel: { id: "t1", client: { user: { id: "bot", bot: true } } },
    deferred: false,
    replied: false,
    inCachedGuild: () => true,
    options: {
      getString: (name: string) => (options[name] as string | undefined) ?? null,
      getInteger: (name: string) => (options[name] as number | undefined) ?? null
    },
    reply: vi.fn(async () => {
      interaction.replied = true;
    }),
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    editReply: vi.fn(async () => {
      interaction.replied = true;
    })
  };
  return interaction;
}

/** An autocomplete with `focused` being typed into and `options` already filled in. */
function typing(focused: string, value: string, options: Record<string, string> = {}): any {
  return {
    guildId: "g1",
    options: {
      getFocused: () => ({ name: focused, value }),
      getString: (name: string) => options[name] ?? null
    },
    respond: vi.fn(async () => undefined)
  };
}

const choicesOf = (interaction: any): { name: string; value: string }[] => interaction.respond.mock.calls[0][0];
const replyOf = (interaction: any) => (interaction.editReply.mock.calls.at(-1) ?? interaction.reply.mock.calls.at(-1))?.[0];

/** What the player answers for a station that starts now. */
const stationStarted = () => ({
  track: { id: "t", title: "Smooth Jazz Lounge", author: "United States · jazz", url: `bypass-station:id=${UUID}`, duration: "0:00", durationMS: 0, thumbnail: null },
  queue: { size: 0, tracks: { size: 0, at: () => undefined }, metadata: { audioBitrate: 128 } },
  searchResult: { tracks: [{}] },
  playlist: null,
  added: 1,
  position: 0
});

const station = (id: string, name: string): Station => ({
  id,
  name,
  streamUrl: "https://radio.example/stream",
  homepage: "",
  favicon: "",
  country: "Uruguay",
  countryCode: "UY",
  tags: ["jazz"],
  codec: "MP3",
  bitrate: 128
});
const show = (id: string, title: string): Show => ({ id, title, author: "Dan Carlin", feedUrl: "https://feeds.example/rss", artwork: "", episodes: 74, genre: "History" });
const episode = (key: string, title: string): Episode => ({ key, title, audioUrl: `https://x/${key}.mp3`, published: new Date(Date.UTC(2026, 0, 2)), durationMs: 600_000, image: "" });

const service = DiscordPlayerService.getInstance();
let play: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(service, "isInitialized").mockReturnValue(true);
  vi.spyOn(service, "getQueue").mockReturnValue(null);
  play = vi.spyOn(service, "play").mockResolvedValue(stationStarted() as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("/station", () => {
  it("plays the station picked from the list", async () => {
    await stationCommand.execute(slash({ name: `bypass-station:id=${UUID}` }));

    expect(play.mock.calls[0][1]).toBe(`bypass-station:id=${UUID}`);
  });

  it("plays the most listened station for typed words, within the country and genre", async () => {
    await stationCommand.execute(slash({ name: "jazz fm", country: "UY", genre: "jazz" }));

    expect(play.mock.calls[0][1]).toBe("bypass-station:name=jazz+fm&country=UY&tag=jazz");
  });

  it("plays a random station when no name is given, within the country, state and genre set", async () => {
    await stationCommand.execute(slash({ country: "US", state: "Texas", genre: "country" }));

    expect(play.mock.calls[0][1]).toBe("bypass-station:country=US&state=Texas&tag=country&random=1");
  });

  it("plays a random station of anywhere for a bare /station", async () => {
    await stationCommand.execute(slash({}));

    expect(play.mock.calls[0][1]).toBe("bypass-station:random=1");
  });

  it("confirms a station as live, not as a song of 0:00", async () => {
    const interaction = slash({ name: `bypass-station:id=${UUID}` });

    await stationCommand.execute(interaction);

    const text = JSON.stringify(replyOf(interaction).components[0].toJSON());
    expect(text).toContain("Smooth Jazz Lounge");
    expect(text).toContain("🔴 LIVE");
    expect(text).not.toContain("0:00");
  });

  it("says what to try when no working station matches", async () => {
    play.mockRejectedValue(new PlayError("noResults"));
    const interaction = slash({ name: "zzz radio" });

    await stationCommand.execute(interaction);

    const { content } = replyOf(interaction);
    expect(content).toContain("Nothing found for `zzz radio`.");
    expect(content).toContain("\n-# 💡 Try another name, or leave out the country or genre.");
    expect(takeRefusal(interaction)).toBe("noResults");
  });

  it("names a picked station that is gone by its pick, not by its query", async () => {
    play.mockRejectedValue(new PlayError("noResults"));
    const interaction = slash({ name: `bypass-station:id=${UUID}` });

    await stationCommand.execute(interaction);

    expect(replyOf(interaction).content).toContain("Nothing found for `the station you picked`.");
    expect(replyOf(interaction).content).not.toContain(UUID);
  });
});

describe("/station autocomplete", () => {
  it("lists stations to pick, with the typed words as a plain search first", async () => {
    const search = vi.spyOn(radioBrowser, "search").mockResolvedValue([station(UUID, "Jazz Uruguay")]);
    const interaction = typing("name", "jazz", { country: "UY", genre: "jazz" });

    await stationCommand.autocomplete(interaction);

    expect(search).toHaveBeenCalledWith({ name: "jazz", country: "UY", tag: "jazz" }, 24);
    expect(choicesOf(interaction)).toEqual([
      { name: '🔍 Search for "jazz"', value: "jazz" },
      { name: "📻 Jazz Uruguay · Uruguay · jazz · 128 kbps", value: `bypass-station:id=${UUID}` }
    ]);
  });

  it("lists the most listened stations for an empty box", async () => {
    const search = vi.spyOn(radioBrowser, "search").mockResolvedValue([station(UUID, "Top FM")]);
    const interaction = typing("name", "");

    await stationCommand.autocomplete(interaction);

    expect(search).toHaveBeenCalledWith({ name: undefined, country: undefined, tag: undefined }, 24);
    expect(choicesOf(interaction).map((c) => c.value)).toEqual([`bypass-station:id=${UUID}`]);
  });

  it("answers in time when the directory is slow, with the typed words", async () => {
    vi.useFakeTimers();
    vi.spyOn(radioBrowser, "search").mockReturnValue(new Promise(() => undefined));
    const interaction = typing("name", "radio paradise");

    const answered = stationCommand.autocomplete(interaction);
    await vi.advanceTimersByTimeAsync(2300);
    await answered;

    expect(choicesOf(interaction)).toEqual([{ name: '🔍 Search for "radio paradise"', value: "radio paradise" }]);
  });

  it("offers the states of the country picked, named with their country", async () => {
    const states = vi.spyOn(radioBrowser, "states").mockResolvedValue([{ name: "Texas", countryCode: "US", stations: 310 }]);
    const byCode = typing("state", "tex", { country: "US" });
    const byName = typing("state", "tex", { country: "United States" });

    await stationCommand.autocomplete(byCode);
    await stationCommand.autocomplete(byName);

    expect(states).toHaveBeenNthCalledWith(1, "tex", "US");
    // A country typed by name is no code the state list can be narrowed by.
    expect(states).toHaveBeenNthCalledWith(2, "tex", undefined);
    expect(choicesOf(byCode)).toEqual([{ name: "Texas (US) · 310 stations", value: "Texas" }]);
  });

  it("lists stations within the state picked", async () => {
    const search = vi.spyOn(radioBrowser, "search").mockResolvedValue([]);
    await stationCommand.autocomplete(typing("name", "", { country: "US", state: "Texas" }));

    expect(search).toHaveBeenCalledWith({ name: undefined, country: "US", state: "Texas", tag: undefined }, 24);
  });

  it("offers countries by code and genres by name, with their station counts", async () => {
    vi.spyOn(radioBrowser, "countries").mockResolvedValue([{ name: "Uruguay", code: "UY", stations: 212 }]);
    vi.spyOn(radioBrowser, "tags").mockResolvedValue([{ name: "jazz", stations: 1840 }]);
    const country = typing("country", "urug");
    const genre = typing("genre", "jaz");

    await stationCommand.autocomplete(country);
    await stationCommand.autocomplete(genre);

    expect(choicesOf(country)).toEqual([{ name: "Uruguay · 212 stations", value: "UY" }]);
    expect(choicesOf(genre)).toEqual([{ name: "jazz · 1840 stations", value: "jazz" }]);
  });
});

describe("/podcast", () => {
  it("plays the latest episode of the show picked", async () => {
    await podcastCommand.execute(slash({ show: "173001861" }));

    expect(play.mock.calls[0][1]).toBe("bypass-podcast:show=173001861");
  });

  it("plays the episode picked and queues the ones after it", async () => {
    await podcastCommand.execute(slash({ show: "173001861", episode: "0123456789ab", more: 2 }));

    expect(play.mock.calls[0][1]).toBe("bypass-podcast:show=173001861&episode=0123456789ab&more=2");
  });

  it("takes the offered \"latest episode\" as no episode", async () => {
    await podcastCommand.execute(slash({ show: "173001861", episode: "latest" }));

    expect(play.mock.calls[0][1]).toBe("bypass-podcast:show=173001861");
  });

  it("confirms an episode whose feed gives no length without calling it live", async () => {
    const started = stationStarted();
    started.track = { ...started.track, title: "Show 74", author: "Hardcore History", url: "bypass-podcast:show=173001861" };
    play.mockResolvedValue(started as never);
    const interaction = slash({ show: "173001861" });

    await podcastCommand.execute(interaction);

    const text = JSON.stringify(replyOf(interaction).components[0].toJSON());
    expect(text).toContain("Show 74");
    expect(text).not.toContain("LIVE");
    expect(text).not.toContain("0:00");
  });

  // An episode of unknown length could run for hours: a server with a length limit refuses it, and says why.
  it("explains why an episode of unknown length is refused on a server with a length limit", async () => {
    play.mockRejectedValue(new PlayError("unknownLength", { max: 600_000 }));
    const interaction = slash({ show: "173001861" });

    await podcastCommand.execute(interaction);

    expect(replyOf(interaction).content).toBe(
      "⏱️ This episode doesn't say how long it is, so it can't be checked against this server's length limit (10:00). A server manager can raise or remove the limit."
    );
    expect(takeRefusal(interaction)).toBe("unknownLength");
  });

  it("names what was not found in the member's words and says what to try", async () => {
    play.mockRejectedValue(new PlayError("noResults"));
    const picked = slash({ show: "173001861" });
    const typedEpisode = slash({ show: "173001861", episode: "blitz" });

    await podcastCommand.execute(picked);
    await podcastCommand.execute(typedEpisode);

    expect(replyOf(picked).content).toContain("Nothing found for `the podcast you picked`.");
    expect(replyOf(picked).content).toContain("\n-# 💡 Pick a podcast from the list, or try its name in other words.");
    expect(replyOf(typedEpisode).content).toContain("Nothing found for `blitz`.");
  });
});

describe("/podcast autocomplete", () => {
  it("lists shows by name, valued by their id", async () => {
    vi.spyOn(podcastDirectory, "searchShows").mockResolvedValue([show("173001861", "Dan Carlin's Hardcore History")]);
    const interaction = typing("show", "hardcore history");

    await podcastCommand.autocomplete(interaction);

    expect(choicesOf(interaction)).toEqual([{ name: "🎙️ Dan Carlin's Hardcore History · Dan Carlin · 74 episodes", value: "173001861" }]);
  });

  it("offers the typed words when no show came back in time", async () => {
    vi.spyOn(podcastDirectory, "searchShows").mockResolvedValue([]);
    const interaction = typing("show", "hardcore history");

    await podcastCommand.autocomplete(interaction);

    expect(choicesOf(interaction)).toEqual([{ name: "🔍 hardcore history", value: "hardcore history" }]);
  });

  // iTunes allows about 20 calls a minute: one or two letters would spend that on every keystroke.
  it("searches only once three letters are typed, offering the words until then", async () => {
    const search = vi.spyOn(podcastDirectory, "searchShows").mockResolvedValue([]);
    const episodes = vi.spyOn(podcastDirectory, "episodes").mockResolvedValue(null);
    const short = typing("show", "ha");
    const shortShow = typing("episode", "", { show: "ha" });

    await podcastCommand.autocomplete(short);
    await podcastCommand.autocomplete(shortShow);

    expect(search).not.toHaveBeenCalled();
    expect(episodes).not.toHaveBeenCalled();
    expect(choicesOf(short)).toEqual([{ name: "🔍 ha", value: "ha" }]);
    expect(choicesOf(shortShow)).toEqual([{ name: "🎙️ Latest episode", value: "latest" }]);
  });

  it("lists the picked show's episodes matching what is typed", async () => {
    const episodes = vi.spyOn(podcastDirectory, "episodes").mockResolvedValue({
      title: "Hardcore History",
      image: "",
      show: show("173001861", "Hardcore History"),
      episodes: [episode("aaaaaaaaaaaa", "Show 74 - Mania for Subjugation III"), episode("bbbbbbbbbbbb", "Show 73 - Blitz")]
    });
    const interaction = typing("episode", "blitz", { show: "173001861" });

    await podcastCommand.autocomplete(interaction);

    expect(episodes).toHaveBeenCalledWith("173001861");
    expect(choicesOf(interaction)).toEqual([{ name: "🎙️ Show 73 - Blitz · 2026-01-02 · 10:00", value: "bbbbbbbbbbbb" }]);
  });

  it("offers the latest episode while the feed cannot be read, and asks for a show first", async () => {
    vi.spyOn(podcastDirectory, "episodes").mockResolvedValue(null);
    const unread = typing("episode", "", { show: "173001861" });
    const noShow = typing("episode", "");

    await podcastCommand.autocomplete(unread);
    await podcastCommand.autocomplete(noShow);

    expect(choicesOf(unread)).toEqual([{ name: "🎙️ Latest episode", value: "latest" }]);
    expect(choicesOf(noShow)).toEqual([{ name: "Pick a podcast first", value: "latest" }]);
  });
});
