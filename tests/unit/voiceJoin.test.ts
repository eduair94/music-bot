import { EventEmitter } from "node:events";
import { Events } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JoinWait, memberJoinedVoice, startVoiceJoinWatch, voiceAccessChanged, waitForVoiceJoin } from "../../services/voiceJoin";

const THREE_MINUTES = 180_000;

/** What became of a wait, readable without awaiting it: "waiting" until it ends. */
function watch(wait: Promise<JoinWait>): { outcome: JoinWait | "waiting" } {
  const state: { outcome: JoinWait | "waiting" } = { outcome: "waiting" };
  void wait.then((outcome) => {
    state.outcome = outcome;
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
    expect(wait.outcome).toBe("joined");
  });

  it("gives up when the time runs out", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    await vi.advanceTimersByTimeAsync(THREE_MINUTES - 1);
    expect(wait.outcome).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.outcome).toBe("timedOut");

    // Joining afterwards finds nothing waiting.
    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe("timedOut");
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

    expect([older.outcome, newer.outcome]).toEqual(["replaced", "waiting"]);

    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect([older.outcome, newer.outcome]).toEqual(["replaced", "joined"]);
  });

  it("lets a request wait its whole time when an older one of the member has run out", async () => {
    const older = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    await vi.advanceTimersByTimeAsync(THREE_MINUTES);
    const newer = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    await vi.advanceTimersByTimeAsync(THREE_MINUTES - 1);
    expect([older.outcome, newer.outcome]).toEqual(["timedOut", "waiting"]);

    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.outcome).toBe("joined");
  });

  it("does not let an older request that arrives late push the newer one out", async () => {
    const newer = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, undefined, Date.now()));
    const older = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, undefined, Date.now() - 10_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(older.outcome).toBe("replaced");
    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.outcome).toBe("joined");
  });

  it("keeps the requests of two members apart", async () => {
    const ana = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));
    const bea = watch(waitForVoiceJoin("g1", "bea", THREE_MINUTES));

    memberJoinedVoice("g1", "bea");
    await vi.advanceTimersByTimeAsync(0);

    expect([ana.outcome, bea.outcome]).toEqual(["waiting", "joined"]);
  });
});

describe("waiting for a channel the bot may enter", () => {
  it("goes on only when the member is in one", async () => {
    let open = false;
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, () => open));

    memberJoinedVoice("g1", "ana"); // another private channel
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe("waiting");

    open = true;
    memberJoinedVoice("g1", "ana");
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe("joined");
  });

  it("goes on when the server lets the bot in, for that server's members alone", async () => {
    const here = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, () => true));
    const elsewhere = watch(waitForVoiceJoin("g2", "ana", THREE_MINUTES, () => true));
    const outside = watch(waitForVoiceJoin("g1", "bea", THREE_MINUTES)); // not in voice: permissions change nothing

    voiceAccessChanged("g1");
    await vi.advanceTimersByTimeAsync(0);

    expect([here.outcome, elsewhere.outcome, outside.outcome]).toEqual(["joined", "waiting", "waiting"]);
  });
});

describe("watching the server's voice channels", () => {
  const client: EventEmitter & { user?: { id: string } } = new EventEmitter();
  client.user = { id: "bot" };
  startVoiceJoinWatch(client as never);
  const voice = (channelId: string | null) => ({ channelId, id: "ana", guild: { id: "g1" } });

  it("takes entering a channel for a join", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    client.emit(Events.VoiceStateUpdate, voice(null), voice("vc1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe("joined");
  });

  it("does not take leaving, or a change inside the same channel (mute, camera), for one", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES));

    client.emit(Events.VoiceStateUpdate, voice("vc1"), voice(null));
    client.emit(Events.VoiceStateUpdate, voice("vc1"), voice("vc1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe("waiting");
  });

  const guild = { id: "g1" };
  it.each([
    ["the channel's permissions", Events.ChannelUpdate, [{}, { guild, isDMBased: () => false }]],
    ["a hidden channel showing up", Events.ChannelCreate, [{ guild }]],
    ["a role's permissions", Events.GuildRoleUpdate, [{}, { guild }]],
    ["a role given to the bot", Events.GuildMemberUpdate, [{}, { id: "bot", guild }]],
    ["who is in a full channel (somebody leaves)", Events.VoiceStateUpdate, [{ channelId: "vc1", id: "bea", guild }, { channelId: null, id: "bea", guild }]]
  ])("looks again after a change to %s", async (_what, event, args) => {
    let open = false;
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, () => open));

    client.emit(event, ...args);
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe("waiting");

    open = true;
    client.emit(event, ...args);
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome).toBe("joined");
  });

  it("does not look again for another member's roles or a direct message", async () => {
    const wait = watch(waitForVoiceJoin("g1", "ana", THREE_MINUTES, () => true));

    client.emit(Events.GuildMemberUpdate, {}, { id: "bea", guild });
    client.emit(Events.ChannelUpdate, {}, { isDMBased: () => true });
    await vi.advanceTimersByTimeAsync(0);

    expect(wait.outcome).toBe("waiting");
  });
});
