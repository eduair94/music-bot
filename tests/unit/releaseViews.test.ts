import { describe, expect, it } from "vitest";
import type { FollowRecord, PrefsRecord, ReleaseRecord } from "../../services/releases/types";
import { artistAutocomplete, buildArtistControls, buildFollowedReply, buildFollowList, buildLatestFeed } from "../../services/releases/views";
import { DEFAULT_FILTERS, type ArtistSummary, type ReleaseSummary } from "../../shared/releases";
import { FakeReleaseSource } from "./helpers/fakeReleaseSource";

const A: ArtistSummary = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", image: "https://i.scdn.co/a", verified: true };
const prefs: PrefsRecord = { userId: "u1", dm: true, push: false, dmBlockedAt: null, digestThreshold: 4, locale: null };
const latest: ReleaseSummary = {
  id: "r".repeat(22), name: "Hit Song", type: "SINGLE", date: "2026-11-20T00:00:00Z", precision: "DAY",
  cover: { small: null, medium: null, large: null }, url: `https://open.spotify.com/album/${"r".repeat(22)}`, trackCount: 1, artists: []
};

const follow = (n: number, extra: Partial<FollowRecord> = {}): FollowRecord & { latest: ReleaseSummary | null } => ({
  ownerType: "user", ownerId: "u1", artistId: String(n).padStart(22, "a"), artistName: `Artist ${n}`, artistImage: null,
  filters: { ...DEFAULT_FILTERS }, muted: false, createdBy: "u1", createdAt: new Date(), latest: n === 1 ? latest : null, ...extra
});

function flatten(json: any): any[] {
  const out: any[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    out.push(node);
    for (const child of node.components ?? []) walk(child);
    if (node.accessory) walk(node.accessory);
  };
  walk(json);
  return out;
}
const text = (json: any) => flatten(json).filter((c) => c.type === 10).map((c) => c.content).join("\n");
const ids = (json: any) => flatten(json).filter((c) => c.type === 2).map((c) => c.custom_id ?? c.url);

describe("buildFollowList", () => {
  it("shows each artist with latest release and paging buttons", () => {
    const follows = Array.from({ length: 7 }, (_, i) => follow(i + 1));
    const json = buildFollowList(follows, 0, prefs).toJSON();
    expect(text(json)).toContain("Artist 1");
    expect(text(json)).toContain("Hit Song");
    expect(text(json)).toContain("7/100");
    expect(text(json)).not.toContain("Artist 6"); // page size 5
    expect(ids(json)).toContain(`releases:manage:${follow(1).artistId}`);
    expect(ids(json)).toContain("releases:page:1");
    expect(ids(json)).toContain("releases:dm:off"); // DMs on → button turns them off
    const page2 = buildFollowList(follows, 1, prefs).toJSON();
    expect(text(page2)).toContain("Artist 6");
    expect(ids(page2)).toContain("releases:page:0");
  });

  it("marks muted artists", () => {
    expect(text(buildFollowList([follow(1, { muted: true })], 0, prefs).toJSON())).toContain("muted");
  });

  it("empty list suggests artists", () => {
    const json = buildFollowList([], 0, prefs, [A]).toJSON();
    expect(text(json)).toContain("don't follow any artists");
    expect(ids(json)).toContain(`releases:follow:${A.id}`);
  });

  it("shows the blocked-DM banner", () => {
    expect(text(buildFollowList([follow(1)], 0, { ...prefs, dmBlockedAt: new Date() }).toJSON())).toContain("can't DM you");
  });
});

describe("buildFollowedReply", () => {
  it("shows the DM hint, the latest release and undo/manage buttons", () => {
    const json = buildFollowedReply({ ok: true, status: "added", artist: A, latest }, prefs).toJSON();
    expect(text(json)).toContain("following **Bad Bunny**");
    expect(text(json)).toContain("Hit Song");
    expect(text(json)).toContain("DM you");
    expect(ids(json)).toEqual(expect.arrayContaining([`releases:undo:${A.id}`, `releases:manage:${A.id}`, `https://open.spotify.com/artist/${A.id}`]));
  });

  it("shows the blocked banner instead of the DM hint when DMs failed", () => {
    const json = buildFollowedReply({ ok: true, status: "exists", artist: A, latest: null }, { ...prefs, dmBlockedAt: new Date() }).toJSON();
    expect(text(json)).toContain("already follow");
    expect(text(json)).toContain("can't DM you");
    expect(text(json)).not.toContain("I'll DM you");
  });
});

describe("buildArtistControls", () => {
  it("has a toggle per filter, mute and unfollow", () => {
    const json = buildArtistControls(follow(1)).toJSON();
    const all = ids(json);
    for (const key of ["albums", "singles", "compilations", "features"]) expect(all).toContain(`releases:filter:${follow(1).artistId}:${key}`);
    expect(all).toContain(`releases:mute:${follow(1).artistId}`);
    expect(all).toContain(`releases:unfollow:${follow(1).artistId}`);
    const unmute = ids(buildArtistControls(follow(1, { muted: true })).toJSON());
    expect(unmute).toContain(`releases:unmute:${follow(1).artistId}`);
  });
});

describe("buildLatestFeed", () => {
  it("lists releases or says nothing is new", () => {
    const record: ReleaseRecord = { ...latest, artists: [{ id: A.id, name: A.name }], kind: "release", artistIds: [A.id], variants: 0, detectedAt: new Date() };
    expect(text(buildLatestFeed([record]).toJSON())).toContain("Hit Song");
    expect(text(buildLatestFeed([]).toJSON())).toContain("Nothing new");
  });
});

describe("artistAutocomplete", () => {
  it("returns ids as values and caps at 25", async () => {
    const source = new FakeReleaseSource();
    for (let i = 0; i < 30; i++) source.artists.set(String(i).padStart(22, "b"), { id: String(i).padStart(22, "b"), name: `Band ${i}`, image: null, verified: i === 0 });
    const choices = await artistAutocomplete("band", source);
    expect(choices).toHaveLength(25);
    expect(choices[0]).toEqual({ name: "Band 0 ✔", value: "0".padStart(22, "b") });
  });

  it("passes links through and stays quiet on empty input or errors", async () => {
    const source = new FakeReleaseSource();
    expect(await artistAutocomplete("", source)).toEqual([]);
    expect((await artistAutocomplete(`https://open.spotify.com/artist/${A.id}`, source))[0].value).toBe(A.id);
    source.failNext = new Error("down");
    expect(await artistAutocomplete("x", source)).toEqual([]);
  });
});

describe("buildFeedView", () => {
  const feed = { guildId: "g1", channelId: "123456789012345678", roleId: "223456789012345678", enabled: true, configuredBy: "u1", lastError: null, lastPostAt: null };

  it("shows channel, role, artists and the error line", async () => {
    const { buildFeedView } = await import("../../services/releases/views");
    const json = buildFeedView("g1", { ...feed, lastError: { code: "missing_send", at: new Date() } }, [follow(1, { ownerType: "guild", ownerId: "g1" })]).toJSON();
    const body = text(json);
    expect(body).toContain("<#123456789012345678>");
    expect(body).toContain("<@&223456789012345678>");
    expect(body).toContain("Artist 1");
    expect(body).toContain("Send Messages");
    expect(body).toContain("1/50");
    expect(ids(json)).toContain("https://music-bot.checkleaked.com/servers/g1/releases");
  });

  it("without channel shows the setup hint, and paused feeds say so", async () => {
    const { buildFeedView } = await import("../../services/releases/views");
    expect(text(buildFeedView("g1", null, []).toJSON())).toContain("/releasefeed channel");
    expect(text(buildFeedView("g1", { ...feed, enabled: false }, []).toJSON())).toContain("Paused");
  });
});

describe("buildFeedView size", () => {
  it("stays within Discord's 4000-character text limit with 50 long-named artists", async () => {
    const { buildFeedView } = await import("../../services/releases/views");
    const long = (n: number) =>
      follow(n, {
        ownerType: "guild",
        ownerId: "g1",
        artistName: `A Very Long Artist Name Number ${n} With Extra Words`,
        latest: { ...latest, name: "An Extremely Long Release Title (Deluxe Edition) [Remastered 2026]" }
      });
    const feed = { guildId: "g1", channelId: "123456789012345678", roleId: null, enabled: true, configuredBy: "u1", lastError: null, lastPostAt: null };
    const json = buildFeedView("g1", feed, Array.from({ length: 50 }, (_, i) => long(i))).toJSON();
    for (const c of flatten(json).filter((x) => x.type === 10)) expect(c.content.length).toBeLessThanOrEqual(4000);
    expect(text(json)).toContain("more");
  });
});

describe("followNames", () => {
  it("names artists from the stored follows, falling back to the id", async () => {
    const { followNames } = await import("../../services/releases/views");
    expect(followNames([follow(1), follow(2)], [follow(2).artistId, "z".repeat(22)])).toBe(`Artist 2, ${"z".repeat(22)}`);
  });
});
