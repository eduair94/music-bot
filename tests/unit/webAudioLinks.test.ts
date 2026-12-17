import { describe, expect, it } from "vitest";
import { isDirectLink, musicServiceOf, MUSIC_SERVICE_NAMES } from "../../services/musicServices";
import { isPlaylistContentType, isWebAudioLink, webAudioLinkKind } from "../../services/webAudio/links";
import { isHlsPlaylist, nameOfPlaylistFile, parsePlaylistFile } from "../../services/webAudio/playlistFile";

describe("webAudioLinkKind", () => {
  it.each([
    ["https://samplelib.com/mp3/sample-3s.mp3", "file"],
    ["https://example.com/a/b/Song%20Name.FLAC?download=1", "file"],
    ["https://cdn.discordapp.com/attachments/1/2/voice.ogg?ex=abc", "file"],
    ["http://example.com/live.aac", "file"],
    ["https://example.com/radio.m3u", "playlist"],
    ["https://example.com/radio.m3u8", "playlist"],
    ["https://somafm.com/groovesalad.pls", "playlist"]
  ])("%s → %s", (url, kind) => {
    expect(webAudioLinkKind(url)).toBe(kind);
    expect(isWebAudioLink(url)).toBe(true);
  });

  it.each(["https://icecast.walmradio.com:8443/classic", "https://example.com/page.html", "https://example.com/", "ftp://example.com/a.mp3", "a.mp3", ""])(
    "says nothing of %s",
    (url) => {
      expect(webAudioLinkKind(url)).toBeNull();
    }
  );

  it("knows playlist content types", () => {
    expect(isPlaylistContentType("audio/x-mpegurl")).toBe(true);
    expect(isPlaylistContentType("application/vnd.apple.mpegurl; charset=utf-8")).toBe(true);
    expect(isPlaylistContentType("audio/x-scpls")).toBe(true);
    expect(isPlaylistContentType("audio/mpeg")).toBe(false);
    expect(isPlaylistContentType(null)).toBe(false);
  });
});

describe("parsePlaylistFile", () => {
  it("reads an extended M3U: titles, lengths, endless streams and relative addresses", () => {
    const text = [
      "﻿#EXTM3U",
      "#EXTINF:215,Artist - First Song",
      "first.mp3",
      "#EXTINF:-1 tvg-logo=\"x.png\",Station Live",
      "https://stream.example.com/live",
      "",
      "# a comment",
      "https://other.example.com/second.ogg",
      "rtsp://not-http.example.com/a"
    ].join("\r\n");
    expect(parsePlaylistFile(text, "https://files.example.com/lists/mix.m3u")).toEqual([
      { url: "https://files.example.com/lists/first.mp3", title: "Artist - First Song", durationSec: 215 },
      { url: "https://stream.example.com/live", title: "Station Live", durationSec: null },
      { url: "https://other.example.com/second.ogg", title: "", durationSec: null }
    ]);
  });

  it("reads a plain M3U (one address per line), as NDR hands out", () => {
    expect(parsePlaylistFile("https://icecast.ndr.de/ndr/ndr2/niedersachsen/mp3/128/stream.mp3\n", "https://www.ndr.de/ndr2.m3u")).toEqual([
      { url: "https://icecast.ndr.de/ndr/ndr2/niedersachsen/mp3/128/stream.mp3", title: "", durationSec: null }
    ]);
  });

  it("reads a PLS in its numbered order, -1 meaning endless", () => {
    const text = [
      "[playlist]",
      "File2=https://ice2.example.com/stream",
      "Title2=Backup server",
      "File1=https://r.bgp.rodeo/listen/outlaw/radio.mp3",
      "Title1=Outlaw – Country Music Radio",
      "Length1=-1",
      "Length2=240",
      "NumberOfEntries=2",
      "Version=2"
    ].join("\n");
    expect(parsePlaylistFile(text, "https://r.bgp.rodeo/public/outlaw/playlist.pls")).toEqual([
      { url: "https://r.bgp.rodeo/listen/outlaw/radio.mp3", title: "Outlaw – Country Music Radio", durationSec: null },
      { url: "https://ice2.example.com/stream", title: "Backup server", durationSec: 240 }
    ]);
  });

  it("refuses HLS playlists, which are segments of one stream", () => {
    const hls = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nseg1.ts\n";
    const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000\naudio/index.m3u8\n";
    expect(isHlsPlaylist(hls)).toBe(true);
    expect(isHlsPlaylist(master)).toBe(true);
    expect(isHlsPlaylist("#EXTM3U\n#EXTINF:-1,Radio\nhttps://x/live\n")).toBe(false);
    expect(() => parsePlaylistFile(hls, "https://x/a.m3u8")).toThrow(/HLS/);
  });

  it("is empty for a file that names nothing", () => {
    expect(parsePlaylistFile("<html>not a playlist</html>", "https://x/a.m3u")).toEqual([]);
    expect(parsePlaylistFile("", "https://x/a.pls")).toEqual([]);
  });

  it("names a playlist file by its file name", () => {
    expect(nameOfPlaylistFile("https://somafm.com/groove_salad-128.pls")).toBe("groove salad 128");
    expect(nameOfPlaylistFile("https://example.com/")).toBe("example.com");
  });
});

describe("musicServiceOf / isDirectLink", () => {
  it.each([
    ["https://music.youtube.com/watch?v=x", "youtube"],
    ["https://youtu.be/x", "youtube"],
    ["https://on.soundcloud.com/abc", "soundcloud"],
    ["https://open.spotify.com/track/x", "spotify"],
    ["https://music.apple.com/us/album/x/1", "apple"],
    ["https://link.deezer.com/s/abc", "deezer"],
    ["https://listen.tidal.com/album/1", "tidal"],
    ["https://tidal.link/abc", "tidal"],
    ["https://blazo.bandcamp.com/", "bandcamp"],
    ["https://www.twitch.tv/directory", "twitch"],
    ["https://player.vimeo.com/video/1", "vimeo"],
    ["https://www.mixcloud.com/x/", "mixcloud"],
    ["https://www.newgrounds.com/audio/listen/1", "newgrounds"]
  ])("%s belongs to %s", (url, service) => {
    expect(musicServiceOf(url)).toBe(service);
    expect(isDirectLink(url)).toBe(false);
  });

  it("names every service", () => {
    expect(MUSIC_SERVICE_NAMES.tidal).toBe("Tidal");
    expect(MUSIC_SERVICE_NAMES.bandcamp).toBe("Bandcamp");
    expect(MUSIC_SERVICE_NAMES.apple).toBe("Apple Music");
  });

  it("calls any other web link a direct link", () => {
    expect(isDirectLink("https://icecast.walmradio.com:8443/classic")).toBe(true);
    expect(isDirectLink("https://cdn.discordapp.com/attachments/1/2/a.mp3")).toBe(true);
    expect(isDirectLink("https://example.com/page")).toBe(true);
    expect(isDirectLink("bypass-station:id=x")).toBe(false);
    expect(isDirectLink("ytsearch1:song")).toBe(false);
    expect(isDirectLink("lofi beats")).toBe(false);
    expect(isDirectLink("file:///etc/passwd")).toBe(false);
  });
});
