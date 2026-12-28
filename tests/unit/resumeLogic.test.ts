import { describe, expect, it } from "vitest";
import { ResumeSnapshotModel } from "../../models/ResumeSnapshot";
import {
  buildSnapshot,
  canResume,
  RESUME_MAX_AGE_MS,
  RESUME_MAX_TRACKS,
  RESUME_MIN_REMAINING_MS,
  RESUME_REWIND_MS,
  resumePlan,
  ResumeSnapshot,
  SessionState,
  skipReason,
  TrackLike
} from "../../services/resume/logic";

const NOW = new Date("2026-12-07T00:19:50Z");

const song = (id: string, over: Partial<TrackLike> = {}): TrackLike => ({
  title: `Song ${id}`,
  author: "Artist",
  url: `https://www.youtube.com/watch?v=${id}`,
  thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  durationMS: 240_000,
  source: "youtube",
  requestedBy: { id: "user-1" },
  ...over
});

const session = (over: Partial<SessionState> = {}): SessionState => ({
  botId: "bot-1",
  guildId: "guild-1",
  now: NOW,
  guessGame: false,
  voiceChannelId: "voice-1",
  textChannelId: "text-1",
  panel: { channelId: "text-1", messageId: "panel-1" },
  current: song("aaaaaaaaaaa"),
  positionMs: 100_000,
  streamMs: 100_000,
  paused: false,
  listeners: 2,
  tracks: [song("bbbbbbbbbbb"), song("ccccccccccc")],
  volume: 80,
  repeatMode: 0,
  autoplay: true,
  autoplaySeen: ["aaaaaaaaaaa"],
  radio: null,
  audioBitrate: 128,
  filters: [],
  ...over
});

const snapshot = (over: Partial<SessionState> = {}): ResumeSnapshot => buildSnapshot(session(over))!;

describe("canResume", () => {
  it("keeps YouTube, SoundCloud, search and music-service tracks", () => {
    expect(canResume(song("aaaaaaaaaaa"))).toBe(true);
    expect(canResume(song("x", { url: "https://soundcloud.com/a/b", source: "soundcloud" }))).toBe(true);
    expect(canResume(song("x", { url: "ytsearch1:Artist - Song audio" }))).toBe(true);
    expect(canResume(song("x", { url: "https://open.spotify.com/track/abc", source: "spotify" }))).toBe(true);
  });

  it("keeps radio stations and podcast episodes (they are played again by their query)", () => {
    expect(canResume(song("x", { url: "bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf", source: "arbitrary" }))).toBe(true);
    expect(canResume(song("x", { url: "bypass-podcast:show=173001861&episode=0123456789ab", source: "arbitrary" }))).toBe(true);
  });

  it("drops uploaded files, local files and tracks without a link", () => {
    expect(canResume(song("x", { url: "https://cdn.discordapp.com/attachments/1/2/a.mp3", source: "arbitrary" }))).toBe(false);
    expect(canResume(song("x", { url: "/app/temp/tts-123.mp3", source: "arbitrary" }))).toBe(false);
    expect(canResume(song("x", { url: "C:\\temp\\tts.mp3" }))).toBe(false);
    expect(canResume(song("x", { url: "" }))).toBe(false);
  });
});

describe("buildSnapshot", () => {
  it("captures the session: song, position, queue and settings", () => {
    const snap = snapshot({ repeatMode: 2, volume: 55, filters: ["nightcore"], audioBitrate: 256 });
    expect(snap).toMatchObject({
      botId: "bot-1",
      guildId: "guild-1",
      savedAt: NOW,
      voiceChannelId: "voice-1",
      textChannelId: "text-1",
      panel: { channelId: "text-1", messageId: "panel-1" },
      positionMs: 100_000,
      paused: false,
      volume: 55,
      repeatMode: 2,
      autoplay: true,
      autoplaySeen: ["aaaaaaaaaaa"],
      audioBitrate: 256,
      filters: ["nightcore"]
    });
    expect(snap.current).toEqual({
      title: "Song aaaaaaaaaaa",
      author: "Artist",
      url: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
      thumbnail: "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg",
      durationSec: 240,
      requestedById: "user-1",
      autoplay: false,
      aiRadio: false
    });
    expect(snap.tracks.map((t) => t.url)).toEqual([
      "https://www.youtube.com/watch?v=bbbbbbbbbbb",
      "https://www.youtube.com/watch?v=ccccccccccc"
    ]);
  });

  it("keeps both clocks: where the song is and where its stream is", () => {
    // Nightcore plays faster: two minutes into the song is less than that into the stream.
    const snap = snapshot({ positionMs: 120_000, streamMs: 100_000, filters: ["nightcore"] });
    expect(snap.positionMs).toBe(120_000);
    expect(snap.streamMs).toBe(100_000);
  });

  it("comes back paused only when someone paused it for the people listening", () => {
    expect(snapshot({ paused: true, listeners: 2 }).paused).toBe(true);
    // Paused because the room emptied: it plays again when people are back.
    expect(snapshot({ paused: true, listeners: 0 }).paused).toBe(false);
    expect(snapshot({ paused: false, listeners: 0 }).paused).toBe(false);
  });

  it("is not taken for a guess game, a queue outside voice, or nothing to play", () => {
    expect(buildSnapshot(session({ guessGame: true }))).toBeNull();
    expect(buildSnapshot(session({ voiceChannelId: null }))).toBeNull();
    expect(buildSnapshot(session({ current: null, tracks: [] }))).toBeNull();
  });

  it("leaves out songs that cannot come back, and the position of one that was playing", () => {
    const file = song("x", { url: "/app/temp/tts.mp3", source: "arbitrary" });
    const snap = snapshot({ current: file, positionMs: 4_000, tracks: [file, song("bbbbbbbbbbb")] });
    expect(snap.current).toBeNull();
    expect(snap.positionMs).toBe(0);
    expect(snap.streamMs).toBe(0);
    expect(snap.tracks).toHaveLength(1);
    expect(buildSnapshot(session({ current: file, tracks: [file] }))).toBeNull();
  });

  it("remembers which songs autoplay or the AI radio picked", () => {
    const snap = snapshot({
      tracks: [song("bbbbbbbbbbb", { metadata: { autoplay: true } }), song("ccccccccccc", { metadata: { autoplay: true, aiRadio: true } })]
    });
    expect(snap.current).toMatchObject({ autoplay: false, aiRadio: false });
    expect(snap.tracks.map((t) => [t.autoplay, t.aiRadio])).toEqual([
      [true, false],
      [true, true]
    ]);
  });

  it("remembers that somebody picked one of autoplay's songs", () => {
    const snap = snapshot({
      current: song("aaaaaaaaaaa", { metadata: { autoplay: true, chosen: true } }),
      tracks: [song("bbbbbbbbbbb", { metadata: { autoplay: true } })]
    });
    // As Mongo keeps it: a field the schema lacks would be dropped.
    const stored = new ResumeSnapshotModel(snap).toObject();
    expect([stored.current?.chosen, stored.tracks[0].chosen]).toEqual([true, undefined]);
  });

  it("remembers which waiting songs were a Founder's priority songs or asked to play next", () => {
    const snap = snapshot({
      tracks: [song("bbbbbbbbbbb", { metadata: { priority: true } }), song("ccccccccccc", { metadata: { playNext: true } }), song("ddddddddddd")]
    });
    expect(snap.tracks.map((t) => [t.priority, t.playNext])).toEqual([
      [true, undefined],
      [undefined, true],
      [undefined, undefined]
    ]);
  });

  it("caps a huge queue", () => {
    const many = Array.from({ length: RESUME_MAX_TRACKS + 50 }, (_, i) => song(String(i).padStart(11, "0")));
    expect(snapshot({ tracks: many }).tracks).toHaveLength(RESUME_MAX_TRACKS);
  });

  it("tolerates missing track fields and odd numbers", () => {
    const bare: TrackLike = { title: "", author: "", url: "ytsearch1:x", durationMS: NaN };
    const snap = snapshot({ current: bare, positionMs: -5, streamMs: NaN, volume: NaN, tracks: [] });
    expect(snap.current).toEqual({
      title: "Unknown",
      author: "",
      url: "ytsearch1:x",
      thumbnail: "",
      durationSec: 0,
      requestedById: null,
      autoplay: false,
      aiRadio: false
    });
    expect(snap.positionMs).toBe(0);
    expect(snap.streamMs).toBe(0);
    expect(snap.volume).toBe(80);
  });
});

describe("resumePlan", () => {
  it("goes back to the song a little before where it was cut", () => {
    const plan = resumePlan(snapshot())!;
    expect(plan.first.url).toContain("aaaaaaaaaaa");
    expect(plan.seekMs).toBe(100_000 - RESUME_REWIND_MS);
    expect(plan.fromMs).toBe(100_000 - RESUME_REWIND_MS);
    expect(plan.rest).toHaveLength(2);
    expect(plan.continues).toBe(true);
  });

  it("seeks on the stream's clock and reports the song's", () => {
    const plan = resumePlan(snapshot({ positionMs: 120_000, streamMs: 100_000, filters: ["nightcore"] }))!;
    expect(plan.seekMs).toBe(100_000 - RESUME_REWIND_MS);
    expect(plan.fromMs).toBe(120_000 - RESUME_REWIND_MS);
  });

  it("starts from the top when the cut came in the first seconds", () => {
    expect(resumePlan(snapshot({ positionMs: 1_000, streamMs: 1_000 }))).toMatchObject({ seekMs: 0, fromMs: 0, continues: true });
  });

  it("moves on to the next song when the cut one was about to end", () => {
    const plan = resumePlan(snapshot({ positionMs: 240_000 - RESUME_MIN_REMAINING_MS + 1 }))!;
    expect(plan.first.url).toContain("bbbbbbbbbbb");
    expect(plan.seekMs).toBe(0);
    expect(plan.continues).toBe(false);
    expect(plan.rest.map((t) => t.url)).toEqual(["https://www.youtube.com/watch?v=ccccccccccc"]);
  });

  it("stays on a paused song even at its very end", () => {
    const plan = resumePlan(snapshot({ positionMs: 238_000, streamMs: 238_000, paused: true }))!;
    expect(plan.first.url).toContain("aaaaaaaaaaa");
    expect(plan).toMatchObject({ seekMs: 238_000 - RESUME_REWIND_MS, continues: true });
  });

  it("replays a looping song from the top instead of dropping it", () => {
    const plan = resumePlan(snapshot({ positionMs: 239_000, repeatMode: 1, tracks: [] }))!;
    expect(plan.first.url).toContain("aaaaaaaaaaa");
    expect(plan).toMatchObject({ seekMs: 0, fromMs: 0, continues: false });
  });

  it("keeps the ending song in a looping queue, behind the others", () => {
    const plan = resumePlan(snapshot({ positionMs: 239_000, repeatMode: 2 }))!;
    expect(plan.first.url).toContain("bbbbbbbbbbb");
    expect(plan.rest.map((t) => t.url)).toEqual([
      "https://www.youtube.com/watch?v=ccccccccccc",
      "https://www.youtube.com/watch?v=aaaaaaaaaaa"
    ]);
    expect(plan).toMatchObject({ seekMs: 0, continues: false });
  });

  it("replays the only song of a looping queue", () => {
    const plan = resumePlan(snapshot({ positionMs: 239_000, repeatMode: 2, tracks: [] }))!;
    expect(plan.first.url).toContain("aaaaaaaaaaa");
    expect(plan.rest).toEqual([]);
    expect(plan).toMatchObject({ seekMs: 0, continues: false });
  });

  it("restarts a live stream (no duration) from now", () => {
    const plan = resumePlan(snapshot({ current: song("aaaaaaaaaaa", { durationMS: 0 }), positionMs: 3_600_000, streamMs: 3_600_000 }))!;
    expect(plan.first.url).toContain("aaaaaaaaaaa");
    expect(plan).toMatchObject({ seekMs: 0, fromMs: 0, continues: true });
  });

  it("starts the queue when nothing was playing", () => {
    const plan = resumePlan(snapshot({ current: null, positionMs: 0 }))!;
    expect(plan.first.url).toContain("bbbbbbbbbbb");
    expect(plan.seekMs).toBe(0);
    expect(plan.rest).toHaveLength(1);
  });

  it("has nothing to do when the last song was ending and the queue is empty", () => {
    expect(resumePlan(snapshot({ positionMs: 239_000, tracks: [] }))).toBeNull();
  });
});

describe("skipReason", () => {
  const ok = { now: new Date(NOW.getTime() + 40_000), voice: "ok" as const, listeners: 2, busy: false };

  it("resumes a fresh session with people still in the channel", () => {
    expect(skipReason(snapshot(), ok)).toBeNull();
  });

  it("gives up on an old snapshot", () => {
    expect(skipReason(snapshot(), { ...ok, now: new Date(NOW.getTime() + RESUME_MAX_AGE_MS + 1) })).toBe("expired");
  });

  it("gives up when the channel is gone or closed to the bot", () => {
    expect(skipReason(snapshot(), { ...ok, voice: "missing" })).toBe("noVoiceChannel");
    expect(skipReason(snapshot(), { ...ok, voice: "unjoinable" })).toBe("cannotJoin");
  });

  it("does not play to an empty channel", () => {
    expect(skipReason(snapshot(), { ...ok, listeners: 0 })).toBe("nobodyListening");
  });

  it("leaves a session someone already started alone", () => {
    expect(skipReason(snapshot(), { ...ok, busy: true })).toBe("busy");
  });

  it("skips a snapshot with nothing left to play", () => {
    expect(skipReason(snapshot({ positionMs: 239_000, tracks: [] }), ok)).toBe("nothingToPlay");
  });
});
