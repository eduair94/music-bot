import { describe, expect, it } from "vitest";
import bandcampAlbum from "../fixtures/sites/bandcamp-album.json";
import bandcampTrack from "../fixtures/sites/bandcamp-track.json";
import mixcloudMix from "../fixtures/sites/mixcloud-mix.json";
import mixcloudUploads from "../fixtures/sites/mixcloud-uploads.json";
import twitchClip from "../fixtures/sites/twitch-clip.json";
import twitchClips from "../fixtures/sites/twitch-clips.json";
import twitchLive from "../fixtures/sites/twitch-live.json";
import twitchVod from "../fixtures/sites/twitch-vod.json";
import vimeoPlayer from "../fixtures/sites/vimeo-player.json";
import { coverOf, parseSiteInfo } from "../../services/sites/info";
import { classifySiteUrl, isSiteUrl, siteOfHost, siteRefusalOf, titleFromUrl } from "../../services/sites/sites";

// The fixtures are real `yt-dlp --dump-single-json [--flat-playlist]` answers
// (December 2026), trimmed to the fields the parser reads.

describe("classifySiteUrl", () => {
  it.each([
    ["https://youtube-dl.bandcamp.com/track/youtube-dl-test-song?from=embed", "bandcamp", "item", "https://youtube-dl.bandcamp.com/track/youtube-dl-test-song"],
    ["https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1/", "bandcamp", "list", "https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1"],
    ["https://vimeo.com/22439234", "vimeo", "item", "https://player.vimeo.com/video/22439234"],
    ["https://vimeo.com/123456/abcdef1234", "vimeo", "item", "https://player.vimeo.com/video/123456?h=abcdef1234"],
    ["https://player.vimeo.com/video/22439234?h=9f8e7d&autoplay=1", "vimeo", "item", "https://player.vimeo.com/video/22439234?h=9f8e7d"],
    ["https://vimeo.com/channels/staffpicks/22439234", "vimeo", "item", "https://player.vimeo.com/video/22439234"],
    ["https://vimeo.com/groups/motion/videos/22439234", "vimeo", "item", "https://player.vimeo.com/video/22439234"],
    ["https://www.twitch.tv/videos/1990742383?t=1h2m", "twitch", "item", "https://www.twitch.tv/videos/1990742383"],
    ["https://www.twitch.tv/Monstercat/clip/MushyElegantAsparagusDendiFace", "twitch", "item", "https://www.twitch.tv/monstercat/clip/MushyElegantAsparagusDendiFace"],
    ["https://clips.twitch.tv/MushyElegantAsparagusDendiFace", "twitch", "item", "https://clips.twitch.tv/MushyElegantAsparagusDendiFace"],
    ["https://m.twitch.tv/monstercat", "twitch", "live", "https://www.twitch.tv/monstercat"],
    ["https://www.twitch.tv/monstercat/clips?range=all", "twitch", "list", "https://www.twitch.tv/monstercat/clips?range=all"],
    ["https://www.twitch.tv/monstercat/videos", "twitch", "list", "https://www.twitch.tv/monstercat/videos"],
    ["https://www.mixcloud.com/dholbach/cryptkeeper/", "mixcloud", "item", "https://www.mixcloud.com/dholbach/cryptkeeper/"],
    ["https://www.mixcloud.com/dholbach/", "mixcloud", "list", "https://www.mixcloud.com/dholbach/uploads/"],
    ["https://www.mixcloud.com/dholbach/playlists/favourites/", "mixcloud", "list", "https://www.mixcloud.com/dholbach/playlists/favourites/"],
    ["https://www.mixcloud.com/live/dholbach/", "mixcloud", "live", "https://www.mixcloud.com/live/dholbach/"],
    ["https://www.newgrounds.com/audio/listen/1234567", "newgrounds", "item", "https://www.newgrounds.com/audio/listen/1234567"],
    ["https://www.newgrounds.com/portal/view/765432", "newgrounds", "item", "https://www.newgrounds.com/portal/view/765432"],
    ["https://someone.newgrounds.com/audio", "newgrounds", "list", "https://someone.newgrounds.com/audio"]
  ])("%s → %s %s", (url, site, kind, canonical) => {
    expect(classifySiteUrl(url)).toEqual({ site, kind, url: canonical });
  });

  it.each([
    // An artist's front page lists albums, a showcase needs signing in, site pages are no channels.
    "https://blazo.bandcamp.com/",
    "https://vimeo.com/showcase/123",
    "https://www.twitch.tv/directory/category/music",
    "https://www.twitch.tv/",
    "https://www.mixcloud.com/discover/jazz/",
    "https://www.newgrounds.com/audio",
    // Other hosts and no links at all.
    "https://www.youtube.com/watch?v=abc",
    "https://evil-bandcamp.com/track/x",
    "ftp://youtube-dl.bandcamp.com/track/x",
    "not a link",
    ""
  ])("leaves %s alone", (url) => {
    expect(classifySiteUrl(url)).toBeNull();
  });

  it("knows each site's host apart from what its page is", () => {
    expect(siteOfHost("https://www.twitch.tv/directory")).toBe("twitch");
    expect(siteOfHost("https://example.com/a.mp3")).toBeNull();
    expect(isSiteUrl("https://www.twitch.tv/directory")).toBe(false);
    expect(isSiteUrl("https://www.twitch.tv/monstercat")).toBe(true);
  });
});

describe("siteRefusalOf", () => {
  it.each([
    ["ERROR: [twitch:stream] monstercat: The channel is not currently live", "offline"],
    ["ERROR: [vimeo] 76979871: This format is DRM protected", "protected"],
    ["ERROR: [vimeo] 1: The web client only works when logged-in", "signIn"],
    ["ERROR: [Newgrounds] 1: Unable to download webpage: HTTP Error 403: Forbidden", "blocked"],
    ["ERROR: [mixcloud] x: Unable to extract track info", "unavailable"]
  ])("%s → %s", (message, reason) => {
    expect(siteRefusalOf(message)).toBe(reason);
  });

  it("names Newgrounds' browser check instead of a passing refusal", () => {
    const message = "ERROR: [Newgrounds] 467339: Unable to download webpage: HTTP Error 403: Forbidden";
    expect(siteRefusalOf(message, "newgrounds")).toBe("browserCheck");
    expect(siteRefusalOf("ERROR: [Bandcamp] x: HTTP Error 403: Forbidden", "bandcamp")).toBe("blocked");
  });
});

describe("titleFromUrl", () => {
  it("makes a sentence of a link's last segment", () => {
    expect(titleFromUrl("https://www.mixcloud.com/dholbach/something-like-bellydance_2026/")).toBe("Something like bellydance 2026");
    expect(titleFromUrl("not a link")).toBe("not a link");
  });
});

describe("parseSiteInfo", () => {
  it("reads a Bandcamp track: the track and its artist, length and cover", () => {
    const listing = parseSiteInfo(bandcampTrack, "https://youtube-dl.bandcamp.com/track/youtube-dl-test-song", 10);
    expect(listing).toMatchObject({ kind: "item" });
    expect(listing!.entries).toEqual([
      {
        url: "https://youtube-dl.bandcamp.com/track/youtube-dl-test-song",
        title: bandcampTrack.track,
        author: bandcampTrack.artist,
        durationSec: 10,
        thumbnail: "https://f4.bcbits.com/img/a3216802731_5.jpg",
        live: false
      }
    ]);
  });

  it("lists a Bandcamp album flat: titles and links, lengths unknown until each plays", () => {
    const listing = parseSiteInfo(bandcampAlbum, "https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1", 2);
    expect(listing).toMatchObject({ kind: "list", title: "Jazz Format Mixtape vol.1" });
    expect(listing!.entries).toHaveLength(2);
    expect(listing!.entries[0]).toMatchObject({ url: "https://blazo.bandcamp.com/track/intro", title: "Intro", durationSec: null, live: false });
  });

  it("drops list entries the caller cannot play on their own", () => {
    const listing = parseSiteInfo(bandcampAlbum, "https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1", 10, (url) => (url.endsWith("/intro") ? null : url));
    expect(listing!.entries.map((e) => e.url)).not.toContain("https://blazo.bandcamp.com/track/intro");
    expect(parseSiteInfo(bandcampAlbum, "https://blazo.bandcamp.com/album/x", 10, () => null)).toBeNull();
  });

  it("names a Mixcloud mix by its uploader, not the tracklist in its artist field", () => {
    const listing = parseSiteInfo(mixcloudMix, "https://www.mixcloud.com/dholbach/cryptkeeper/", 1);
    expect(listing!.entries[0]).toMatchObject({ title: "Cryptkeeper", author: "dholbach", durationSec: 3723, live: false });
  });

  it("titles Mixcloud upload entries from their links (yt-dlp lists only links)", () => {
    const listing = parseSiteInfo(mixcloudUploads, "https://www.mixcloud.com/dholbach/uploads/", 10);
    expect(listing!.entries[2]).toMatchObject({
      url: "https://www.mixcloud.com/dholbach/something-like-something-like-bellydance-2026-aftershow/",
      title: "Something like something like bellydance 2026 aftershow",
      durationSec: null
    });
  });

  it("reads a live Twitch channel as live, titled by its stream title, with a cover Discord can size", () => {
    const listing = parseSiteInfo(twitchLive, "https://www.twitch.tv/sarahmahoneymusic", 1);
    expect(listing!.entries[0]).toEqual({
      url: "https://www.twitch.tv/sarahmahoneymusic",
      title: "Pusheen Plays Piano! !sl",
      author: "SarahMahoneyMusic",
      durationSec: null,
      thumbnail: "https://static-cdn.jtvnw.net/previews-ttv/live_user_sarahmahoneymusic-640x360.jpg",
      live: true
    });
  });

  it("reads Twitch VODs, clips and clip lists", () => {
    expect(parseSiteInfo(twitchVod, "https://www.twitch.tv/videos/1990742383", 1)!.entries[0]).toMatchObject({ author: "Monstercat", durationSec: 3407, live: false });
    expect(parseSiteInfo(twitchClip, "https://www.twitch.tv/monstercat/clip/MushyElegantAsparagusDendiFace", 1)!.entries[0]).toMatchObject({
      title: "when muzzy b2b going quantum drops the crab rave",
      durationSec: 35
    });
    const clips = parseSiteInfo(twitchClips, "https://www.twitch.tv/monstercat/clips?range=all", 10);
    expect(clips).toMatchObject({ kind: "list" });
    expect(clips!.entries[1]).toMatchObject({ url: "https://www.twitch.tv/monstercat/clip/MushyElegantAsparagusDendiFace", durationSec: 35 });
  });

  it("reads a Vimeo video from its player page", () => {
    expect(parseSiteInfo(vimeoPlayer, "https://player.vimeo.com/video/22439234", 1)!.entries[0]).toMatchObject({
      title: "The Mountain",
      author: "TSO Photography",
      durationSec: 185
    });
  });

  it("is null for nothing at all", () => {
    expect(parseSiteInfo(null, "https://x.bandcamp.com/track/a", 1)).toBeNull();
    expect(parseSiteInfo({ _type: "playlist", entries: [] }, "https://x.bandcamp.com/album/a", 1)).toBeNull();
  });
});

describe("coverOf", () => {
  it("keeps https covers only", () => {
    expect(coverOf({ thumbnail: "http://x/a.jpg" })).toBeNull();
    expect(coverOf({ thumbnails: [{ url: "https://x/small.jpg" }, { url: "https://x/big.jpg" }] })).toBe("https://x/big.jpg");
  });
});
