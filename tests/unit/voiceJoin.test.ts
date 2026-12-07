import { EventEmitter } from "node:events";
import { Events } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memberJoinedVoice, startVoiceJoinWatch, waitForVoiceJoin } from "../../services/voiceJoin";

const THREE_MINUTES = 180_000;

/** What became of a wait, readable without awaiting it: "waiting", true (joined) or false. */
function watch(wait: Promise<boolean>): { outcome: boolean | "waiting" } {
  const state: { outcome: boolean | "waiting" } = { outcome: "waiting" };
  void wait.then((joined) => {
    state.outcome = joined;
  });
  return state;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  // Let every wait of the test run out, so none leaks into the next one.
  vi.advanceTimersByTime(THREE_MINUTES);
  vi.useRealTimers();
});

describe("waiting for a member to join a voice channel", () => {
  it("goes on when the member joins", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(wait.outcome).toBe("waiting");

    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe(true);
  });

  it("gives up when the time runs out", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    await vi.advanceTimersByTimeAsync(THREE_MINUTES - 1);
    expect(wait.outcome).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.outcome).toBe(false);

    // Joining afterwards finds nothing waiting.
    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe(false);
  });

  it("is not set off by someone else joining, or by the member joining in another server", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    memberJoinedVoice("g1", "bea");
    memberJoinedVoice("g2", "ana");
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe("waiting");
  });

  // Someone told to join a channel often types the command again: the song must not play twice.
  it("keeps one request of a member waiting: a newer one takes its place", async () => {
    const older = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    const newer = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    await vi.advanceTimersByTimeAsync(0);

    expect([older.outcome, newer.outcome]).toEqual([false, "waiting"]);

    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect([older.outcome, newer.outcome]).toEqual([false, true]);
  });

  it("lets a request wait its whole time when an older one of the member has run out", async () => {
    const older = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    await vi.advanceTimersByTimeAsync(THREE_MINUTES);
    const newer = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    await vi.advanceTimersByTimeAsync(THREE_MINUTES - 1);
    expect([older.outcome, newer.outcome]).toEqual([false, "waiting"]);

    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.outcome).toBe(true);
  });

  it("keeps the requests of two members apart", async () => {
    const ana = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    const bea = watch(waitForVoiceJoin("g1", "bea", THREE_MINUTES));

    memberJoinedVoice("g1", "bea");
    await vi.advanceTimersByTimeAsync(0);

    expect([ana.outcome, bea.outcome]).toEqual(["waiting", true]);
  });
});

describe("watching the server's voice channels", () => {
  const client = new EventEmitter();
  startVoiceJoinWatch(client as never);
  const voice = (channelId: string | null) => ({ channelId, id: "ana", guild: { id: "g1" } });

  it("takes entering a channel for a join", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    client.emit(Events.VoiceStateUpdate, voice(null), voice("vc1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe(true);
  });

  it("does not take leaving, or a change inside the same channel (mute, camera), for one", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    client.emit(Events.VoiceStateUpdate, voice("vc1"), voice(null));
    client.emit(Events.VoiceStateUpdate, voice("vc1"), voice("vc1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe("waiting");
  });
});
