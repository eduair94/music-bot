import { describe, expect, it } from "vitest";
import {
  driftSeekMs,
  FOLLOW_IDLE_MS,
  followSong,
  keepPresence,
  pickFollowInstance,
  seekTargetMs,
  spotifyCover,
  spotifyNow,
  type FollowCandidate
} from "../../services/follow/logic";
import { parsePresenceInstances, presenceInstances, presenceListsPrimary } from "../../shared/fleet";

const START = new Date("2026-12-15T12:00:00Z");
const spotify = (over: Record<string, unknown> = {}) => ({
  type: 2,
  name: "Spotify",
  syncId: "4uLU6hMCjMI75M1A2tKUQC",
  details: "Never Gonna Give You Up",
  state: "Rick Astley",
  assets: { largeText: "Whenever You Need Somebody", largeImage: "spotify:ab67616d0000b273baf89eb11ec7c657805d2da0" },
  timestamps: { start: START, end: new Date(START.getTime() + 213_000) },
  ...over
});

describe("spotifyCover", () => {
  it("turns Discord's spotify: asset into the i.scdn.co image", () => {
    expect(spotifyCover("spotify:ab67616d0000b273baf89eb11ec7c657805d2da0")).toBe(
      "https://i.scdn.co/image/ab67616d0000b273baf89eb11ec7c657805d2da0"
    );
  });
  it.each([null, undefined, "", "mp:external/abc", "spotify:../evil"])("ignores %s", (value) => {
    expect(spotifyCover(value as string | null | undefined)).toBeNull();
  });
});

describe("spotifyNow", () => {
  it("reads the song from a Spotify listening activity", () => {
    expect(spotifyNow([{ type: 0, name: "Minecraft" }, spotify({ state: "Daft Punk; Pharrell Williams; Nile Rodgers" })])).toEqual({
      trackId: "4uLU6hMCjMI75M1A2tKUQC",
      title: "Never Gonna Give You Up",
      artists: ["Daft Punk", "Pharrell Williams", "Nile Rodgers"],
      album: "Whenever You Need Somebody",
      cover: "https://i.scdn.co/image/ab67616d0000b273baf89eb11ec7c657805d2da0",
      startedAt: START.getTime(),
      durationMs: 213_000
    });
  });

  it("is null without a Spotify song (other listening apps, no track id, no title)", () => {
    expect(spotifyNow([])).toBeNull();
    expect(spotifyNow([spotify({ name: "Apple Music" })])).toBeNull();
    expect(spotifyNow([spotify({ type: 0 })])).toBeNull();
    expect(spotifyNow([spotify({ syncId: null })])).toBeNull();
    expect(spotifyNow([spotify({ details: "  " })])).toBeNull();
  });

  it("copes with missing timestamps and assets", () => {
    const now = spotifyNow([spotify({ timestamps: null, assets: null })]);
    expect(now).toMatchObject({ startedAt: null, durationMs: null, album: null, cover: null, artists: ["Rick Astley"] });
  });
});

describe("followSong", () => {
  it("builds the song the player matches on YouTube Music, with Last.fm's fields", () => {
    const now = spotifyNow([spotify({ state: "Daft Punk; Pharrell Williams" })])!;
    expect(followSong(now)).toEqual({
      title: "Never Gonna Give You Up",
      artist: "Daft Punk, Pharrell Williams",
      artists: ["Daft Punk", "Pharrell Williams"],
      album: "Whenever You Need Somebody",
      durationSec: 213,
      thumbnail: "https://i.scdn.co/image/ab67616d0000b273baf89eb11ec7c657805d2da0"
    });
  });
});

describe("seekTargetMs", () => {
  const now = spotifyNow([spotify()])!;
  it("does not seek near the start (the song just began)", () => {
    expect(seekTargetMs(now, START.getTime() + 9_000)).toBeNull();
  });
  it("seeks to the member's position mid-song", () => {
    expect(seekTargetMs(now, START.getTime() + 95_000)).toBe(95_000);
  });
  it("does not seek into the last seconds of the song", () => {
    expect(seekTargetMs(now, START.getTime() + 200_000)).toBeNull();
  });
  it("does not seek without timestamps", () => {
    expect(seekTargetMs({ ...now, startedAt: null }, START.getTime() + 95_000)).toBeNull();
    expect(seekTargetMs({ ...now, durationMs: null }, START.getTime() + 95_000)).toBeNull();
  });
});

describe("driftSeekMs", () => {
  const now = spotifyNow([spotify()])!;
  it("leaves small differences alone", () => {
    expect(driftSeekMs(now, START.getTime() + 60_000, 55_000)).toBeNull();
  });
  it("follows a seek in Spotify (forward or back)", () => {
    expect(driftSeekMs(now, START.getTime() + 150_000, 40_000)).toBe(150_000);
    expect(driftSeekMs(now, START.getTime() + 20_000, 90_000)).toBe(20_000);
  });
  it("lets a jump back to the start play from there", () => {
    expect(driftSeekMs(now, START.getTime() + 2_000, 90_000)).toBe(0);
  });
});

describe("keepPresence", () => {
  it("keeps only the followed member and Spotify listeners", () => {
    expect(keepPresence({ followed: true, listeningOnSpotify: false })).toBe(true);
    expect(keepPresence({ followed: false, listeningOnSpotify: true })).toBe(true);
    expect(keepPresence({ followed: false, listeningOnSpotify: false })).toBe(false);
  });
});

describe("presence instances", () => {
  it("parses the per-instance list", () => {
    expect(parsePresenceInstances("2, 3,4")).toEqual([2, 3, 4]);
    expect(parsePresenceInstances("4,2,2,9,x,")).toEqual([2, 4]);
    expect(parsePresenceInstances(undefined)).toEqual([]);
  });

  it("never lists the primary: its intent needs Discord's review, and asking without it fails the login", () => {
    expect(presenceInstances({ PRESENCE_INTENT_INSTANCES: "1,2" })).toEqual([2]);
    expect(presenceListsPrimary("1, 2")).toBe(true);
    expect(presenceListsPrimary("2,3,4")).toBe(false);
  });
});

describe("pickFollowInstance", () => {
  const VOICE = "900000000000000001";
  const OTHER = "900000000000000002";
  const c = (instance: number, over: Partial<FollowCandidate> = {}): FollowCandidate => ({
    instance,
    online: true,
    inGuild: true,
    premium: instance > 4,
    voiceChannelId: null,
    hasTrack: false,
    listeners: 0,
    boundTo: null,
    allowedChannels: [],
    ...over
  });
  const pick = (candidates: FollowCandidate[], presence = [2, 3, 4], premiumActive = false) =>
    pickFollowInstance({ voiceChannelId: VOICE, candidates, presence, premiumActive });

  it("uses a presence instance already in the member's channel", () => {
    expect(pick([c(1), c(2), c(3, { voiceChannelId: VOICE, hasTrack: true, listeners: 2 })])).toEqual({ kind: "instance", instance: 3 });
  });

  it("is blocked by a bot without presence that is in the channel", () => {
    expect(pick([c(1, { voiceChannelId: VOICE, hasTrack: true, listeners: 1 }), c(2)])).toEqual({ kind: "blocked", instance: 1 });
  });

  it("prefers a free presence instance, lowest number first", () => {
    expect(pick([c(1), c(3), c(2, { voiceChannelId: OTHER, hasTrack: true, listeners: 3 }), c(4)])).toEqual({ kind: "instance", instance: 3 });
  });

  it("takes an idle presence instance from another channel when nothing else is free", () => {
    expect(pick([c(1), c(2, { voiceChannelId: OTHER })])).toEqual({ kind: "instance", instance: 2 });
  });

  it("skips offline ones, ones not in the server, and channels they may not serve", () => {
    expect(pick([c(2, { online: false }), c(3, { inGuild: false }), c(4, { allowedChannels: [OTHER] })])).toEqual({ kind: "none" });
  });

  it("Premium instances only for Premium servers", () => {
    expect(pick([c(5)], [5])).toEqual({ kind: "none" });
    expect(pick([c(5)], [5], true)).toEqual({ kind: "instance", instance: 5 });
  });
});

describe("FOLLOW_IDLE_MS", () => {
  it("is two minutes", () => expect(FOLLOW_IDLE_MS).toBe(120_000));
});
