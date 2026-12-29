import { EventEmitter } from "events";
import { Player, Track } from "discord-player";
import { AttachmentExtractor } from "@discord-player/extractor";
import { Client, GatewayIntentBits } from "discord.js";
import { PassThrough } from "stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import bandcampAlbum from "../fixtures/sites/bandcamp-album.json";
import bandcampTrack from "../fixtures/sites/bandcamp-track.json";
import twitchLive from "../fixtures/sites/twitch-live.json";
import { SITE_AUDIO_FORMAT, SiteExtractor } from "../../services/sites/extractor";
import { WebAudioExtractor, type FileProbe } from "../../services/webAudio/extractor";
import { isLiveStream, isLiveTrack, sourceSearchEngine } from "../../services/sourceQueries";

// The yt-dlp site and direct-link extractors on a real discord-player Player
// (no Discord login, no network): what a link turns into, why one gives
// nothing, and which extractor streams the tracks.

const ALBUM = "https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1";
const SONG = "https://youtube-dl.bandcamp.com/track/youtube-dl-test-song";
const CHANNEL = "https://www.twitch.tv/sarahmahoneymusic";
const MIXES = "https://www.mixcloud.com/dj/playlists/mixes/";
const MIX = "https://www.mixcloud.com/dj/mix-two/";

const describeLink = vi.fn(async (url: string): Promise<unknown> => {
  if (url === ALBUM) return bandcampAlbum;
  if (url === SONG || url.startsWith("https://blazo.bandcamp.com/track/")) return { ...bandcampTrack, webpage_url: url, title: `Described ${url.split("/").pop()}` };
  if (url === CHANNEL) return twitchLive;
  if (url === MIXES) return { _type: "playlist", title: "Mixes", entries: [{ url: "https://www.mixcloud.com/dj/mix-one/" }, { url: MIX }] };
  if (url.startsWith("https://www.mixcloud.com/dj/mix-")) return { title: `Described ${url.split("/").at(-2)}`, uploader: "DJ", duration: 3600, webpage_url: url };
  if (url === "https://www.twitch.tv/monstercat") throw new Error("ERROR: [twitch:stream] monstercat: The channel is not currently live");
  if (url === "https://player.vimeo.com/video/1") throw new Error("ERROR: [vimeo] 1: This video is DRM protected");
  throw new Error("ERROR: Unsupported URL");
});

/** A fake yt-dlp process per run: the test writes its audio; killed, it closes like a real one. */
const procs: (EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill: () => void; killed: boolean })[] = [];
const spawn = vi.fn(() => {
  const proc = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
    kill: () => {
      if (proc.killed) return;
      proc.killed = true;
      setImmediate(() => proc.emit("close", null));
    }
  });
  procs.push(proc);
  return proc;
});

/** Web servers: a file, an Icecast stream, playlist files, an HLS list, a web page. */
const RADIO_PLS = "[playlist]\nFile1=https://s1.radio.example/stream\nTitle1=Radio Y\nFile2=https://s2.radio.example/stream\nNumberOfEntries=2\n";
const FILES_M3U = "#EXTM3U\n#EXTINF:215,Band - Song One\nsong1.mp3\n#EXTINF:180,Band - Song Two\nsub/song2.mp3\n";
const HLS = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nseg1.aac\n";

const servers: Record<string, { headers: Record<string, string>; body?: string; status?: number; endless?: boolean }> = {
  "https://files.example/music/Song%20One.mp3": { headers: { "content-type": "audio/mpeg", "content-length": "4000" } },
  "https://radio.example:8000/live": { headers: { "content-type": "audio/mpeg", "icy-name": "Radio X", "icy-br": "128" }, endless: true },
  "https://radio.example/plain.mp3": { headers: { "content-type": "audio/mpeg" }, endless: true },
  "https://radio.example/listen.pls": { headers: { "content-type": "audio/x-scpls" }, body: RADIO_PLS },
  "https://s1.radio.example/stream": { headers: { "content-type": "audio/mpeg", "icy-name": "Radio Y" }, endless: true },
  "https://files.example/mix.m3u": { headers: { "content-type": "audio/x-mpegurl" }, body: FILES_M3U },
  "https://files.example/song1.mp3": { headers: { "content-type": "audio/mpeg", "content-length": "4000" } },
  "https://cdn.example/live.m3u8": { headers: { "content-type": "application/vnd.apple.mpegurl" }, body: HLS },
  "https://example.com/page": { headers: { "content-type": "text/html; charset=utf-8" }, body: "<!doctype html><title>x</title>" },
  "https://example.com/gone.mp3": { headers: {}, status: 404, body: "" }
};

const webFetch = vi.fn(async (input: string | URL) => {
  const url = String(input);
  const server = servers[url];
  if (!server) throw new Error(`getaddrinfo ENOTFOUND ${new URL(url).hostname}`);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(server.body ?? `audio of ${url}`));
      if (!server.endless) controller.close();
    }
  });
  return Object.defineProperty(new Response(body, { status: server.status ?? 200, headers: server.headers }), "url", { value: url });
});

const probe = vi.fn(async (body: { destroy(): void }): Promise<FileProbe> => {
  body.destroy();
  return { durationSec: 215, title: "Song One", author: "Band" };
});

let client: Client;
let player: Player;

beforeAll(async () => {
  client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  player = new Player(client, { skipFFmpeg: false });
  await player.extractors.register(AttachmentExtractor, {});
  await player.extractors.register(SiteExtractor, { describe: describeLink, spawn: spawn as never });
  await player.extractors.register(WebAudioExtractor, { fetch: webFetch as unknown as typeof fetch, probe: probe as never });
});

afterAll(async () => {
  await player.destroy();
  await client.destroy();
});

beforeEach(() => {
  describeLink.mockClear();
  webFetch.mockClear();
  probe.mockClear();
  spawn.mockClear();
  procs.length = 0;
});

/** A search as the player service makes it: a link one of Bypass's extractors plays goes to that extractor alone. */
function find(query: string) {
  return player.search(query, { searchEngine: sourceSearchEngine(query) as never });
}

async function streamingExtractor(track: Track): Promise<string | null> {
  const found = await player.extractors.run(async (ext) => ext.validate(track.url, track.queryType));
  return found?.extractor?.identifier ?? null;
}

function read(stream: unknown, ms = 200): Promise<string> {
  const s = stream as PassThrough;
  return new Promise((resolve) => {
    let data = "";
    s.on("data", (c: Buffer) => (data += c.toString()));
    s.on("end", () => resolve(data));
    setTimeout(() => resolve(data), ms);
  });
}

const site = () => player.extractors.get(SiteExtractor.identifier) as SiteExtractor;
const web = () => player.extractors.get(WebAudioExtractor.identifier) as WebAudioExtractor;

describe("yt-dlp site links on the player", () => {
  it("play a recording as one track named after its site, streamed by the site extractor", async () => {
    const result = await find(SONG);
    expect(result.playlist).toBeNull();
    const [track] = result.tracks;
    expect(track.title).toContain("youtube-dl test song");
    expect(track.source).toBe("bandcamp");
    expect(track.durationMS).toBeGreaterThan(0);
    expect(await streamingExtractor(track)).toBe(SiteExtractor.identifier);
  });

  it("queue an album from one flat listing, its first song described before it plays", async () => {
    const result = await find(ALBUM);
    expect(result.playlist).toMatchObject({ title: "Jazz Format Mixtape vol.1", type: "album", url: ALBUM });
    expect(result.tracks).toHaveLength(3);
    expect(describeLink).toHaveBeenNthCalledWith(1, ALBUM, { flat: true, limit: 200 });
    expect(describeLink).toHaveBeenNthCalledWith(2, "https://blazo.bandcamp.com/track/intro", {});
    expect(describeLink).toHaveBeenCalledTimes(2);
    expect(result.tracks[0].durationMS).toBeGreaterThan(0);
    // The others have no length yet, and are no live streams for it.
    expect(result.tracks[1].durationMS).toBe(0);
    expect(isLiveTrack(result.tracks[1])).toBe(false);
  });

  it("stream a song with the site's audio format, and describe a listed song as it starts", async () => {
    const later = (await find(MIXES)).tracks[1];
    const listedTitle = later.title;
    const stream = await site().stream(later);
    expect(spawn).toHaveBeenCalledTimes(1);
    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1];
    expect(args).toContain(SITE_AUDIO_FORMAT);
    expect(args).toContain(later.url);
    procs[0].stdout.write("audio");
    expect(await read(stream)).toBe("audio");
    (stream as PassThrough).destroy();
    await vi.waitFor(() => expect(later.title).not.toBe(listedTitle));
    expect(later.durationMS).toBeGreaterThan(0);
  });

  it("play a live channel as a live stream", async () => {
    const [track] = (await find(CHANNEL)).tracks;
    expect(track.source).toBe("twitch");
    expect(track.durationMS).toBe(0);
    expect(isLiveStream(track)).toBe(true);
  });

  it("say why a link gave nothing: an offline channel, a protected video", async () => {
    expect((await find("https://www.twitch.tv/monstercat")).isEmpty()).toBe(true);
    expect(site().refusalFor("https://twitch.tv/monstercat")).toBe("offline");
    expect((await find("https://player.vimeo.com/video/1")).isEmpty()).toBe(true);
    expect(site().refusalFor("https://player.vimeo.com/video/1")).toBe("protected");
    expect(site().refusalFor(CHANNEL)).toBeNull();
  });

  it("stream a site link saved without its lookup (back after a restart)", async () => {
    const bare = new Track(player, { title: "Song", url: SONG, queryType: "bypassSite" as never, raw: {} });
    expect(await streamingExtractor(bare)).toBe(SiteExtractor.identifier);
  });
});

describe("direct links on the player", () => {
  it("play an audio file with the length and tags read from its first bytes", async () => {
    const [track] = (await find("https://files.example/music/Song%20One.mp3")).tracks;
    expect(track).toMatchObject({ title: "Song One", author: "Band", durationMS: 215_000 });
    expect(await streamingExtractor(track)).toBe(WebAudioExtractor.identifier);
    expect(await read(await web().stream(track))).toBe("audio of https://files.example/music/Song%20One.mp3");
  });

  it("play an Icecast stream as one live track named by the station", async () => {
    const [track] = (await find("https://radio.example:8000/live")).tracks;
    expect(track).toMatchObject({ title: "Radio X", author: "radio.example", durationMS: 0 });
    expect(isLiveStream(track)).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it("take audio with neither a length nor a size for a stream", async () => {
    probe.mockResolvedValueOnce({ durationSec: null, title: null, author: null });
    const [track] = (await find("https://radio.example/plain.mp3")).tracks;
    expect(track).toMatchObject({ title: "plain.mp3", durationMS: 0 });
    expect(isLiveStream(track)).toBe(true);
  });

  it("play a radio's PLS file as one live station, streamed from its first server", async () => {
    const result = await find("https://radio.example/listen.pls");
    expect(result.playlist).toBeNull();
    const [track] = result.tracks;
    expect(track).toMatchObject({ title: "Radio Y", url: "https://radio.example/listen.pls", durationMS: 0 });
    const stream = await web().stream(track);
    expect(await read(stream)).toBe("audio of https://s1.radio.example/stream");
    (stream as PassThrough).destroy();
  });

  it("stream a radio's playlist link saved without its lookup from the stream it names", async () => {
    const bare = new Track(player, { title: "Radio Y", url: "https://radio.example/listen.pls", queryType: "bypassWebAudio" as never, raw: {} });
    expect(await streamingExtractor(bare)).toBe(WebAudioExtractor.identifier);
    const stream = await web().stream(bare);
    expect(await read(stream)).toBe("audio of https://s1.radio.example/stream");
    (stream as PassThrough).destroy();
  });

  it("queue an M3U list of files as a playlist, links resolved against the list", async () => {
    const result = await find("https://files.example/mix.m3u");
    expect(result.playlist).toMatchObject({ title: "mix", url: "https://files.example/mix.m3u" });
    expect(result.tracks.map((t) => [t.url, t.title, t.durationMS])).toEqual([
      ["https://files.example/song1.mp3", "Band - Song One", 215_000],
      ["https://files.example/sub/song2.mp3", "Band - Song Two", 180_000]
    ]);
  });

  it("refuse an HLS list, a web page and a dead link, and say which", async () => {
    for (const [url, reason] of [
      ["https://cdn.example/live.m3u8", "hls"],
      ["https://example.com/page", "notAudio"],
      ["https://example.com/gone.mp3", "unreachable"],
      ["https://nowhere.example/a.mp3", "unreachable"]
    ] as const) {
      expect((await find(url)).isEmpty()).toBe(true);
      expect(web().refusalFor(url)).toBe(reason);
    }
  });
});
