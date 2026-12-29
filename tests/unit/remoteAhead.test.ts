import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteAhead, SPELL_MS } from "../../services/youtubeRemote";
import { isBotCheck } from "../../services/ytdlpStream";

const URL = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
const FILE = "https://files.example/a.m4a";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("isBotCheck", () => {
  it("knows YouTube's refusal of the server, with either apostrophe", () => {
    expect(isBotCheck("ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm you’re not a bot. This helps protect our community.")).toBe(true);
    expect(isBotCheck("ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm you're not a bot")).toBe(true);
  });

  it("is not a refusal of one video", () => {
    expect(isBotCheck("ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm your age")).toBe(false);
    expect(isBotCheck("ERROR: HTTP Error 403: Forbidden")).toBe(false);
  });
});

describe("fetching the next song ahead", () => {
  it("asks for nothing while YouTube answers this server", async () => {
    const ask = vi.fn(async () => FILE);
    await new RemoteAhead(ask).prepare(URL);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks once per song during a spell, and stops ten minutes after the last refusal", async () => {
    const ask = vi.fn(async () => FILE);
    const remote = new RemoteAhead(ask);
    remote.noteBotCheck();
    await remote.prepare(URL);
    await remote.prepare(URL);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SPELL_MS);
    await remote.prepare(URL.replace("aaa", "bbb"));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("gives the song's turn the request already on its way", async () => {
    let answer!: (url: string) => void;
    const ask = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    const remote = new RemoteAhead(ask);
    remote.noteBotCheck();
    const ahead = remote.prepare(URL);
    const turn = remote.audioUrl(URL);
    answer(FILE);
    await ahead;
    expect(await turn).toBe(FILE);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("gives the song's turn the address already fetched, once and for half an hour", async () => {
    // The service can fail to write down what it stored (2026-12-29): asked again, it downloads the song again.
    const ask = vi.fn(async () => FILE);
    const remote = new RemoteAhead(ask);
    remote.noteBotCheck();
    await remote.prepare(URL);
    expect(await remote.audioUrl(URL)).toBe(FILE);
    expect(ask).toHaveBeenCalledTimes(1);
    await remote.audioUrl(URL);
    expect(ask).toHaveBeenCalledTimes(2);

    const late = URL.replace("aaa", "bbb");
    await remote.prepare(late);
    expect(ask).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(30 * 60_000);
    await remote.audioUrl(late);
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it("asks again at the song's turn when fetching it ahead failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ask = vi.fn<(source: string) => Promise<string>>().mockRejectedValueOnce(new Error("HTTP 502")).mockResolvedValue(FILE);
    const remote = new RemoteAhead(ask);
    remote.noteBotCheck();
    await remote.prepare(URL);
    expect(warn).toHaveBeenCalledOnce();
    expect(await remote.audioUrl(URL)).toBe(FILE);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("only fetches YouTube songs: not a station, a podcast or another site", async () => {
    const ask = vi.fn(async () => FILE);
    const remote = new RemoteAhead(ask);
    remote.noteBotCheck();
    for (const url of ["bypass-station:id=1", "https://soundcloud.com/a/b", "https://example.com/watch?v=aaaaaaaaaaa", "ytsearch1:a - b"]) await remote.prepare(url);
    expect(ask).not.toHaveBeenCalled();
  });
});
