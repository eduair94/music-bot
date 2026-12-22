import { EventEmitter } from "node:events";
import { Collection } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isFollowed } from "../../services/follow/registry";
import { FollowService, type FollowDeps } from "../../services/follow/service";
import { isLeavingToRejoin } from "../../services/voiceReady";
import { PlayRejection } from "../../utils/playFlow";

vi.mock("../../services/voiceReady", async (original) => ({
  ...(await original<typeof import("../../services/voiceReady")>()),
  isLeavingToRejoin: vi.fn(() => false)
}));

const GUILD = "100000000000000001";
const VOICE = "200000000000000001";
const TEXT = "300000000000000001";
const ALICE = "400000000000000001";
const BOB = "400000000000000002";
const T0 = Date.parse("2026-12-15T12:00:00Z");

const spotify = (trackId: string, title: string, startedAt = T0, durationMs = 200_000) => ({
  type: 2,
  name: "Spotify",
  syncId: trackId,
  details: title,
  state: "Artist A; Artist B",
  assets: { largeText: "Album", largeImage: "spotify:ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaa" },
  timestamps: { start: new Date(startedAt), end: new Date(startedAt + durationMs) }
});

function fakeQueue() {
  const upcoming: Array<{ id: string }> = [];
  const queue: any = {
    deleted: false,
    currentTrack: null as { id: string } | null,
    tracks: { get size() { return upcoming.length; }, toArray: () => [...upcoming] },
    upcoming,
    removeTrack: vi.fn((track: { id: string }) => upcoming.splice(upcoming.indexOf(track), 1)),
    metadata: {},
    options: { leaveOnEnd: true },
    channel: { members: new Collection<string, { id: string; user: { bot: boolean } }>() },
    paused: false,
    node: {
      playbackTime: 0,
      isPaused: () => queue.paused,
      pause: vi.fn(() => (queue.paused = true)),
      resume: vi.fn(() => (queue.paused = false)),
      skip: vi.fn(() => {
        queue.currentTrack = upcoming.shift() ?? null;
        return true;
      }),
      seek: vi.fn(async () => true)
    }
  };
  return queue;
}

function setup() {
  const presences = new Collection<string, { userId: string; activities: unknown[]; guild: unknown }>();
  const voiceStates = new Collection<string, { channelId: string | null }>();
  const posts: string[] = [];
  let queue: any = null;
  let tracks = 0;
  const member = (id: string, channelId: string | null = VOICE) => ({
    id,
    user: { bot: false },
    voice: { channel: channelId ? { id: channelId } : null }
  });
  const guild: any = {
    id: GUILD,
    presences: { cache: presences },
    voiceStates: { cache: voiceStates },
    members: { cache: new Collection([[ALICE, member(ALICE)], [BOB, member(BOB)]]), fetch: vi.fn(async () => null) },
    channels: {
      cache: new Collection<string, unknown>([
        [VOICE, { id: VOICE, isVoiceBased: () => true }],
        [TEXT, { id: TEXT, isSendable: () => true }]
      ])
    }
  };
  const listening = (userId: string, activity: unknown | null) => {
    presences.set(userId, { userId, activities: activity ? [activity] : [], guild });
    voiceStates.set(userId, { channelId: VOICE });
  };

  /** Runs while a song is being queued (before enqueue answers), to stage races. */
  let during: (() => unknown) | null = null;
  const deps: FollowDeps = {
    enqueue: vi.fn(async (request: any) => {
      const wasPlaying = Boolean(queue?.currentTrack);
      queue ??= fakeQueue();
      const q = queue;
      const track = { id: `t${++tracks}`, raw: { ...request.song }, requestedBy: { id: request.member.id } };
      if (!wasPlaying) queue.currentTrack = track;
      else queue.upcoming.unshift(track);
      // The player reports the add while the song is being queued.
      service.handleTrackAdd(GUILD, [track]);
      if (during) {
        const run = during;
        during = null;
        await run();
      }
      return { track, queue: q, position: wasPlaying ? 1 : 0 };
    }),
    getQueue: () => queue,
    stopMusic: vi.fn(async (q: any) => {
      q.deleted = true;
      queue = null;
    }),
    restoreOptions: vi.fn(async (q: any) => {
      q.options.leaveOnEnd = true;
    }),
    allowed: vi.fn(async () => null),
    post: vi.fn(async (_guild, _channel, content: string) => {
      posts.push(content);
    }),
    readMarker: vi.fn(async () => null),
    claimMarker: vi.fn(async () => true),
    refreshMarker: vi.fn(async () => undefined),
    releaseMarker: vi.fn(async () => undefined),
    now: () => Date.now()
  };
  const service = new FollowService(deps);
  const start = (userId = ALICE) =>
    service.start({ guild, member: guild.members.cache.get(userId), textChannelId: TEXT, locale: "en" });
  return {
    service,
    deps,
    guild,
    posts,
    listening,
    start,
    queue: () => queue,
    setQueue: (q: any) => (queue = q),
    whileQueuing: (fn: () => unknown) => (during = fn)
  };
}

describe("FollowService", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 5_000);
  });
  afterEach(() => vi.useRealTimers());

  it("refuses when the member plays nothing on Spotify", async () => {
    const t = setup();
    t.listening(ALICE, null);
    const outcome = await t.start();
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("can't see a song on your Spotify");
    expect(t.deps.enqueue).not.toHaveBeenCalled();
    expect(isFollowed(GUILD, ALICE)).toBe(false);
  });

  it("plays the member's song, keeps the bot in the channel between songs and announces it", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    const outcome = await t.start();

    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain("listening along with your Spotify");
    const request = vi.mocked(t.deps.enqueue).mock.calls[0][0];
    expect(request).toMatchObject({ query: "Artist A, Artist B - Song A", next: true });
    expect(request.song).toMatchObject({ title: "Song A", artist: "Artist A, Artist B", artists: ["Artist A", "Artist B"], album: "Album", durationSec: 200 });
    expect(t.queue().metadata.follow).toEqual({ userId: ALICE });
    expect(t.queue().options.leaveOnEnd).toBe(false);
    expect(t.posts[0]).toContain("listening along with <@" + ALICE + ">'s Spotify");
    expect(t.deps.claimMarker).toHaveBeenCalledWith(GUILD, expect.objectContaining({ instance: 1, userId: ALICE, voiceChannelId: VOICE }));
    expect(isFollowed(GUILD, ALICE)).toBe(true);
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
  });

  it("seeks to the member's position when the song starts mid-way, not near the top", async () => {
    const t = setup();
    vi.setSystemTime(T0 + 90_000);
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    await t.service.handleStart(GUILD, "t1");
    expect(t.queue().node.seek).toHaveBeenCalledWith(90_000);

    const near = setup();
    near.listening(ALICE, spotify("trackA", "Song A", T0 + 85_000));
    await near.start();
    await near.service.handleStart(GUILD, "t1");
    expect(near.queue().node.seek).not.toHaveBeenCalled();
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
    await near.service.stop(near.guild, near.guild.members.cache.get(ALICE));
  });

  it("switches songs with the member, replacing the one playing", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    t.service.handlePresence(GUILD, ALICE, [spotify("trackB", "Song B", T0 + 4_000)]);
    await vi.waitFor(() => expect(t.deps.enqueue).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(t.queue().node.skip).toHaveBeenCalledTimes(1));
    expect(vi.mocked(t.deps.enqueue).mock.calls[1][0].query).toBe("Artist A, Artist B - Song B");
    // Our own songs are not a takeover.
    expect(t.service.followedIn(GUILD)).toBe(ALICE);
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
  });

  it("pauses with Spotify, resumes the same song, and gives up after 2 minutes paused", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    const queue = t.queue();

    t.service.handlePresence(GUILD, ALICE, []);
    await vi.waitFor(() => expect(queue.node.pause).toHaveBeenCalled());
    t.service.handlePresence(GUILD, ALICE, [spotify("trackA", "Song A")]);
    await vi.waitFor(() => expect(queue.node.resume).toHaveBeenCalled());
    expect(t.deps.enqueue).toHaveBeenCalledTimes(1);

    t.service.handlePresence(GUILD, ALICE, []);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(t.service.followedIn(GUILD)).toBe(ALICE);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.service.followedIn(GUILD)).toBeNull();
    expect(t.deps.stopMusic).toHaveBeenCalled();
    expect(t.posts.at(-1)).toContain("Spotify was paused for 2 minutes");
    expect(t.deps.releaseMarker).toHaveBeenCalledWith(GUILD, expect.objectContaining({ userId: ALICE }));
  });

  it("follows a seek in Spotify", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    t.queue().node.playbackTime = 5_000;
    t.service.handlePresence(GUILD, ALICE, [spotify("trackA", "Song A", T0 + 5_000 - 120_000)]);
    await vi.waitFor(() => expect(t.queue().node.seek).toHaveBeenCalledWith(120_000));
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
  });

  it("stops when the member leaves the voice channel", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    t.service.handleVoice(GUILD, ALICE, null);
    await vi.waitFor(() => expect(t.service.followedIn(GUILD)).toBeNull());
    expect(t.deps.stopMusic).toHaveBeenCalled();
    expect(t.posts.at(-1)).toContain("left the voice channel");
    expect(isFollowed(GUILD, ALICE)).toBe(false);
  });

  it("goes on while the bot leaves only to join again, and ends when it is really out", async () => {
    const t = setup();
    const client: any = Object.assign(new EventEmitter(), { user: { id: "bot" } });
    t.service.attach(client);
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    const out = { id: "bot", client, guild: t.guild, channelId: null };
    vi.mocked(isLeavingToRejoin).mockReturnValueOnce(true);
    client.emit("voiceStateUpdate", {}, out);
    await vi.advanceTimersByTimeAsync(10);
    expect(t.service.followedIn(GUILD)).toBe(ALICE);
    client.emit("voiceStateUpdate", {}, out);
    await vi.waitFor(() => expect(t.service.followedIn(GUILD)).toBeNull());
  });

  it("ends when someone else queues music, keeping their music", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    const queue = t.queue();
    t.service.handleTrackAdd(GUILD, [{ raw: {}, requestedBy: { id: BOB } }]);
    await vi.waitFor(() => expect(t.service.followedIn(GUILD)).toBeNull());
    expect(t.deps.stopMusic).not.toHaveBeenCalled();
    expect(t.deps.restoreOptions).toHaveBeenCalledWith(queue);
    expect(queue.metadata.follow).toBeUndefined();
    expect(t.posts.at(-1)).toContain(`<@${BOB}> queued music, so listen along with <@${ALICE}> stopped`);
  });

  it("allows one listen-along per server", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    t.listening(BOB, spotify("trackB", "Song B"));
    await t.start(ALICE);
    expect((await t.start(ALICE)).message).toContain("already listening along with you");
    const busy = await t.start(BOB);
    expect(busy.ok).toBe(false);
    expect(busy.message).toContain(`listening along with <@${ALICE}>`);

    const other = setup();
    other.listening(BOB, spotify("trackB", "Song B"));
    vi.mocked(other.deps.readMarker).mockResolvedValue({ instance: 3, userId: ALICE, voiceChannelId: VOICE });
    expect((await other.start(BOB)).ok).toBe(false);
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
  });

  it("lets only the member, or someone allowed to stop the music, end it", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    vi.mocked(t.deps.allowed).mockResolvedValueOnce("🔒 no");
    const refused = await t.service.stop(t.guild, t.guild.members.cache.get(BOB));
    expect(refused).toMatchObject({ ok: false });
    expect(refused.message).toContain(`Only <@${ALICE}>`);

    const stopped = await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
    expect(stopped.ok).toBe(true);
    expect(stopped.message).toBe(`Stopped listening along with <@${ALICE}>.`);
    expect(t.deps.stopMusic).toHaveBeenCalled();
    expect((await t.service.stop(t.guild, t.guild.members.cache.get(ALICE))).message).toContain("Nobody is being listened along with");
  });

  it("asks for the DJ rule before replacing music other people hear", async () => {
    const t = setup();
    const queue = fakeQueue();
    queue.currentTrack = { id: "theirs" };
    queue.channel.members.set(BOB, { id: BOB, user: { bot: false } });
    t.setQueue(queue);
    t.listening(ALICE, spotify("trackA", "Song A"));
    vi.mocked(t.deps.allowed).mockResolvedValueOnce("🔒 DJs only");
    const outcome = await t.start();
    expect(outcome).toEqual({ ok: false, message: "🔒 DJs only" });
    expect(t.deps.allowed).toHaveBeenCalledWith(expect.objectContaining({ id: ALICE }), "skip");
    expect(t.deps.enqueue).not.toHaveBeenCalled();
  });

  it("ends with the reason when the server refuses a later song", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    vi.mocked(t.deps.enqueue).mockRejectedValueOnce(new PlayRejection("channelNotAllowed"));
    t.service.handlePresence(GUILD, ALICE, [spotify("trackB", "Song B")]);
    await vi.waitFor(() => expect(t.service.followedIn(GUILD)).toBeNull());
    expect(t.posts.at(-1)).toContain(`Listen along with <@${ALICE}> stopped:`);
  });

  it("takes the song back and fails when /follow stop lands while the first song is queued", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    t.whileQueuing(() => t.service.stop(t.guild, t.guild.members.cache.get(ALICE)));
    const queueBefore = () => t.queue();
    const outcome = await t.start();

    expect(outcome).toEqual({ ok: false, message: "Listen along stopped before it could start." });
    expect(t.deps.stopMusic).toHaveBeenCalled();
    expect(queueBefore()).toBeNull();
    expect(t.service.followedIn(GUILD)).toBeNull();
    expect(isFollowed(GUILD, ALICE)).toBe(false);
    expect(t.deps.releaseMarker).toHaveBeenCalled();
    // No marker refresher left running for a session that never was.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves the music alone when the member leaves while the next song is queued", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    const queue = t.queue();
    t.whileQueuing(() => t.service.handleVoice(GUILD, ALICE, null));
    t.service.handlePresence(GUILD, ALICE, [spotify("trackB", "Song B")]);
    await vi.waitFor(() => expect(t.service.followedIn(GUILD)).toBeNull());
    await vi.waitFor(() => expect(t.deps.enqueue).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(0);
    // Song B was never started for a member who is gone, and nothing sets follow mode again.
    expect(queue.node.skip).not.toHaveBeenCalled();
    expect(queue.metadata.follow).toBeUndefined();
    expect(t.posts.at(-1)).toContain("left the voice channel");
  });

  it("treats music someone else queues during its own enqueue as a takeover, and gives way to it", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    t.whileQueuing(() => {
      const theirs = { id: "bob-song", raw: {}, requestedBy: { id: BOB } };
      t.queue().upcoming.push(theirs);
      t.service.handleTrackAdd(GUILD, [theirs]);
    });
    const outcome = await t.start();

    expect(outcome.ok).toBe(false);
    expect(t.posts.at(-1)).toContain(`<@${BOB}> queued music, so listen along with <@${ALICE}> stopped`);
    // Alice's song was playing: it gives way to Bob's instead of stopping everything.
    expect(t.queue().node.skip).toHaveBeenCalledTimes(1);
    expect(t.queue().currentTrack.id).toBe("bob-song");
    expect(t.deps.stopMusic).not.toHaveBeenCalled();
  });

  it("refuses when another instance claimed the server first", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    vi.mocked(t.deps.claimMarker).mockResolvedValueOnce(false);
    vi.mocked(t.deps.readMarker).mockResolvedValueOnce(null).mockResolvedValueOnce({ instance: 3, userId: BOB, voiceChannelId: VOICE, session: "x" });
    const outcome = await t.start();
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain(`listening along with <@${BOB}>`);
    expect(t.deps.enqueue).not.toHaveBeenCalled();
    expect(isFollowed(GUILD, ALICE)).toBe(false);
  });

  it("refreshes its marker while it runs and stops refreshing when it ends", async () => {
    const t = setup();
    t.listening(ALICE, spotify("trackA", "Song A"));
    await t.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.deps.refreshMarker).toHaveBeenCalledWith(GUILD, expect.objectContaining({ userId: ALICE }));
    await t.service.stop(t.guild, t.guild.members.cache.get(ALICE));
    vi.mocked(t.deps.refreshMarker).mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.deps.refreshMarker).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
