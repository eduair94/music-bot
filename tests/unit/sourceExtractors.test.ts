import { readFileSync } from "fs";
import { join } from "path";
import { Player, Track } from "discord-player";
import { AttachmentExtractor, SoundCloudExtractor } from "@discord-player/extractor";
import { Client, GatewayIntentBits } from "discord.js";
import { PassThrough } from "stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import search from "../fixtures/stations/search.json";
import { createPodcastDirectory } from "../../services/podcasts/directory";
import { PodcastExtractor } from "../../services/podcasts/extractor";
import { onAirOf } from "../../services/stations/onAir";
import { StationExtractor } from "../../services/stations/extractor";
import { toStation, type RadioBrowser } from "../../services/stations/radioBrowser";
import { sourceSearchEngine } from "../../services/sourceQueries";
import { MIN_METAINT } from "../../services/httpAudioStream";

// The extractors on a real discord-player Player (no Discord login): what a
// station or podcast query turns into, and which extractor streams it.

const STATION = toStation(search[0])!;
const FEED = readFileSync(join(__dirname, "../fixtures/podcasts/feed.xml"), "utf8");

const stations: RadioBrowser = {
  search: vi.fn(async () => [STATION]),
  byId: vi.fn(async (id: string) => (id === STATION.id ? STATION : null)),
  click: vi.fn(async () => undefined),
  countries: vi.fn(async () => []),
  states: vi.fn(async () => []),
  tags: vi.fn(async () => [])
};

const directoryFetch = vi.fn(async (input: string | URL) => {
  const url = new URL(String(input));
  if (url.hostname === "itunes.apple.com") {
    return new Response(
      JSON.stringify({ results: [{ collectionId: 173001861, collectionName: "Hardcore History", artistName: "Dan Carlin", feedUrl: "https://feeds.example/hh", trackCount: 3 }] })
    );
  }
  return new Response(FEED);
});

/** One ICY metadata interval of station audio. */
const STATION_AUDIO = "a".repeat(MIN_METAINT);

/** Audio for the stream tests: an ICY station that names its song, or a plain file. */
const audioFetch = vi.fn(async (input: string | URL) => {
  const url = String(input);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (url === STATION.streamUrl) {
        const meta = Buffer.alloc(49);
        meta[0] = 3;
        Buffer.from("StreamTitle='Miles Davis - So What';").copy(meta, 1);
        controller.enqueue(new Uint8Array(Buffer.concat([Buffer.from(STATION_AUDIO), meta])));
      } else {
        controller.enqueue(new TextEncoder().encode(`audio of ${url}`));
        controller.close();
      }
    }
  });
  return new Response(body, { headers: { "content-type": "audio/mpeg", ...(url === STATION.streamUrl ? { "icy-metaint": String(MIN_METAINT) } : {}) } });
});

let client: Client;
let player: Player;

beforeAll(async () => {
  client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  player = new Player(client, { skipFFmpeg: false });
  await player.extractors.register(AttachmentExtractor, {});
  await player.extractors.register(SoundCloudExtractor, {});
  await player.extractors.register(StationExtractor, { directory: stations, fetch: audioFetch as unknown as typeof fetch });
  await player.extractors.register(PodcastExtractor, { directory: createPodcastDirectory({ fetch: directoryFetch as unknown as typeof fetch }), fetch: audioFetch as unknown as typeof fetch });
});

afterAll(async () => {
  await player.destroy();
  await client.destroy();
});

/** A search as the player service makes it (services/discordPlayer.ts `play`): a source query goes to its own extractor. */
function find(query: string) {
  return player.search(query, { searchEngine: sourceSearchEngine(query) as never });
}

/** The extractor discord-player would stream `track` with: the first that validates its url and query type. */
async function streamingExtractor(track: Track): Promise<string | null> {
  const found = await player.extractors.run(async (ext) => ext.validate(track.url, track.queryType));
  return found?.extractor?.identifier ?? null;
}

function read(stream: unknown): Promise<string> {
  const s = stream as PassThrough;
  return new Promise((resolve) => {
    let data = "";
    s.on("data", (c: Buffer) => (data += c.toString()));
    s.on("end", () => resolve(data));
    setTimeout(() => resolve(data), 200);
  });
}

describe("station queries on the player", () => {
  // discord-player sends a query starting "<word>:" to the extractor claiming that word:
  // none may claim words a song can start with ("station: wanna get away").
  it("claim no discord-player protocol", () => {
    for (const word of ["station", "podcast", "bypass"]) {
      expect(player.extractors.store.find((e) => e.protocols.includes(word))).toBeUndefined();
    }
  });

  it("become one live track for the station", async () => {
    const result = await find(`bypass-station:id=${STATION.id}`);
    expect(result.tracks).toHaveLength(1);
    const [track] = result.tracks;
    expect(track).toMatchObject({ title: "Smooth Jazz Lounge", author: "Brazil · jazz, smooth jazz", url: `bypass-station:id=${STATION.id}`, thumbnail: STATION.favicon });
    expect(track.durationMS).toBe(0);
    expect(await streamingExtractor(track)).toBe(StationExtractor.identifier);
  });

  it("search the directory for words and filters", async () => {
    const result = await find("bypass-station:name=smooth&country=BR&tag=jazz");
    expect(result.tracks[0]?.title).toBe("Smooth Jazz Lounge");
    expect(stations.search).toHaveBeenCalledWith({ name: "smooth", country: "BR", tag: "jazz" }, 1);
  });

  // 2026-12-30: 12 of 330 listed stations refuse the bot or never answer; a new server got one from its second command and left.
  describe("with no station named", () => {
    const other = (n: number) => ({ ...STATION, id: `0000000${n}-0000-0000-0000-000000000000`, name: `Station ${n}`, streamUrl: `https://radio.example/${n}` });
    const answer = (byStation: Record<number, () => Response | Promise<Response>>) =>
      audioFetch.mockImplementation(async (input) => byStation[Number(String(input).at(-1))]());
    const audio = () => new Response("audio", { headers: { "content-type": "audio/mpeg" } });
    const usual = audioFetch.getMockImplementation()!;
    beforeEach(() => vi.mocked(stations.search).mockResolvedValueOnce([other(1), other(2), other(3)]));
    afterEach(() => void audioFetch.mockImplementation(usual));

    it("take the first of three that answers with audio", async () => {
      answer({ 1: () => new Response("", { status: 403 }), 2: () => new Response("<html>", { headers: { "content-type": "text/html" } }), 3: audio });
      expect((await find("bypass-station:random=1")).tracks.map((t) => t.title)).toEqual(["Station 3"]);
      expect(stations.search).toHaveBeenLastCalledWith(expect.objectContaining({ random: true }), 3);
    });

    it("pass over one that answers and sends no sound", async () => {
      answer({ 1: () => new Response(null, { status: 204 }), 2: () => new Response(new ReadableStream({ start: (c) => c.close() }), { headers: { "content-type": "audio/mpeg" } }), 3: audio });
      expect((await find("bypass-station:random=1")).tracks[0].title).toBe("Station 3");
    });

    it("keep the most listened one of a genre when it answers", async () => {
      answer({ 1: audio, 2: audio, 3: audio });
      expect((await find("bypass-station:tag=jazz")).tracks[0].title).toBe("Station 1");
    });

    it("give the first when none answers: its failure is what the member is told", async () => {
      answer({ 1: () => Promise.reject(new Error("refused")), 2: () => new Response("", { status: 401 }), 3: () => new Response("", { status: 404 }) });
      expect((await find("bypass-station:random=1")).tracks[0].title).toBe("Station 1");
    });

    it("never swap a station asked for by name", async () => {
      vi.mocked(stations.search).mockReset().mockResolvedValue([STATION]);
      audioFetch.mockClear();
      expect((await find("bypass-station:name=jazz")).tracks[0].title).toBe(STATION.name);
      expect(stations.search).toHaveBeenLastCalledWith(expect.objectContaining({ name: "jazz" }), 1);
      expect(audioFetch).not.toHaveBeenCalled();
    });
  });

  it("find nothing for an unknown station (the pipeline then says so)", async () => {
    expect((await find("bypass-station:id=00000000-0000-0000-0000-000000000000")).isEmpty()).toBe(true);
  });

  it("stream the station, report the play once and pass on the song on air", async () => {
    const [track] = (await find(`bypass-station:id=${STATION.id}`)).tracks;
    const extractor = player.extractors.get(StationExtractor.identifier)!;
    const first = await extractor.stream(track);
    expect(await read(first)).toBe(STATION_AUDIO);
    expect(onAirOf(track)).toBe("Miles Davis - So What");
    (first as PassThrough).destroy();
    // A seek or an effect streams the same track again: not another play.
    (await extractor.stream(track) as PassThrough).destroy();
    expect(stations.click).toHaveBeenCalledTimes(1);
  });

  it("stream a station known only by its query (back after a restart)", async () => {
    const bare = new Track(player, { title: "Smooth Jazz Lounge", url: `bypass-station:id=${STATION.id}`, queryType: "bypassStation" as never, raw: {} });
    expect(await streamingExtractor(bare)).toBe(StationExtractor.identifier);
    const stream = await player.extractors.get(StationExtractor.identifier)!.stream(bare);
    expect(await read(stream)).toBe(STATION_AUDIO);
    (stream as PassThrough).destroy();
  });
});

describe("podcast queries on the player", () => {
  it("play the latest episode of a show as a seekable track", async () => {
    const result = await find("bypass-podcast:show=173001861");
    expect(result.playlist).toBeNull();
    const [track] = result.tracks;
    expect(track.title).toBe("Bonus: Q&A with Dan & friends");
    expect(track.author).toBe("Hardcore History");
    expect(track.durationMS).toBe(3725 * 1000);
    expect(track.url).toMatch(/^bypass-podcast:show=173001861&episode=[0-9a-f]{12}$/);
    expect(await streamingExtractor(track)).toBe(PodcastExtractor.identifier);
    expect(await read(await player.extractors.get(PodcastExtractor.identifier)!.stream(track))).toBe("audio of https://cdn.example.com/bonus.mp3?x=1&y=2");
  });

  it("find an episode by the words of its title, with the next ones as a playlist", async () => {
    const result = await find("bypass-podcast:show=173001861&episode=subjugation%20III&more=3");
    expect(result.playlist?.title).toBe("Hardcore History");
    expect(result.tracks.map((t) => t.title)).toEqual(["Show 73 - Mania for Subjugation III", "Show 74 - Mania for Subjugation IV", "Bonus: Q&A with Dan & friends"]);
  });

  it("find nothing for an episode the feed does not have", async () => {
    expect((await find("bypass-podcast:show=173001861&episode=no%20such%20episode")).isEmpty()).toBe(true);
  });

  it("stream an episode known only by its query", async () => {
    const latest = (await find("bypass-podcast:show=173001861")).tracks[0];
    const bare = new Track(player, { title: latest.title, url: latest.url, queryType: "bypassPodcast" as never, raw: {} });
    const stream = await player.extractors.get(PodcastExtractor.identifier)!.stream(bare);
    expect(await read(stream)).toBe("audio of https://cdn.example.com/bonus.mp3?x=1&y=2");
  });
});
