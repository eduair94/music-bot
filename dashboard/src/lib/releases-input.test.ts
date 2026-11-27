import { describe, expect, it } from "vitest";
import { parseFeedPatch, parseFollowBody, parsePrefsPatch, parsePushSubscription } from "./releases-input";

const key = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";

describe("parsePushSubscription", () => {
  it("accepts a browser subscription", () => {
    expect(
      parsePushSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", expirationTime: null, keys: { p256dh: key, auth: "tBHItJI5svbpez7KI4CCXg" } })
    ).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: key, auth: "tBHItJI5svbpez7KI4CCXg" } });
  });

  it("rejects http endpoints, missing or junk keys and oversized input", () => {
    expect(parsePushSubscription({ endpoint: "http://x/y", keys: { p256dh: key, auth: "abc" } })).toBeNull();
    expect(parsePushSubscription({ endpoint: "https://x/y" })).toBeNull();
    expect(parsePushSubscription({ endpoint: "https://x/y", keys: { p256dh: "not base64!", auth: "abc" } })).toBeNull();
    expect(parsePushSubscription({ endpoint: `https://x/${"a".repeat(1100)}`, keys: { p256dh: key, auth: "abc" } })).toBeNull();
    expect(parsePushSubscription(null)).toBeNull();
  });
});

describe("parsePrefsPatch", () => {
  it("keeps booleans, clamps the digest threshold and drops junk", () => {
    expect(parsePrefsPatch({ dm: false, push: true, digestThreshold: 50, userId: "evil", dmBlockedAt: null })).toEqual({ dm: false, push: true, digestThreshold: 20 });
    expect(parsePrefsPatch({ digestThreshold: 1 })).toEqual({ digestThreshold: 2 });
    expect(parsePrefsPatch({ dm: "yes" })).toBeNull();
    expect(parsePrefsPatch([])).toBeNull();
  });
});

describe("parseFollowBody", () => {
  it("accepts ids and links, rejects names", () => {
    expect(parseFollowBody({ artist: "4q3ewBCX7sLwd24euuV69X" })).toEqual({ artistId: "4q3ewBCX7sLwd24euuV69X" });
    expect(parseFollowBody({ artist: "https://open.spotify.com/artist/4q3ewBCX7sLwd24euuV69X?si=1", filters: { features: true } })).toEqual({
      artistId: "4q3ewBCX7sLwd24euuV69X",
      filters: { albums: true, singles: true, compilations: false, features: true }
    });
    expect(parseFollowBody({ artist: "bad bunny" })).toBeNull();
    expect(parseFollowBody({})).toBeNull();
  });
});

describe("parseFeedPatch", () => {
  it("validates snowflakes, artist refs and the enabled flag", () => {
    expect(parseFeedPatch({ channelId: "123456789012345678", roleId: null, enabled: true })).toEqual({ channelId: "123456789012345678", roleId: null, enabled: true });
    expect(parseFeedPatch({ follow: "4q3ewBCX7sLwd24euuV69X" })).toEqual({ follow: "4q3ewBCX7sLwd24euuV69X" });
    expect(parseFeedPatch({ unfollow: "4q3ewBCX7sLwd24euuV69X" })).toEqual({ unfollow: "4q3ewBCX7sLwd24euuV69X" });
    expect(parseFeedPatch({ channelId: "abc" })).toBeNull();
    expect(parseFeedPatch({ follow: "name" })).toBeNull();
    expect(parseFeedPatch({})).toBeNull();
  });
});
