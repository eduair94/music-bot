/**
 * Resolve one link per source the way the bot does, without logging in to
 * Discord: Spotify / Apple Music / Deezer / Tidal links through the link
 * bridge (services/linkBridge.ts), Bypass's own sources (yt-dlp sites, direct
 * links) through their extractors (services/sourceQueries.ts), the rest
 * through the registered extractors. Needs network (and yt-dlp for the sites).
 * Usage: npx ts-node --transpile-only scripts/testSources.ts [label filter]
 */
import { SoundCloudExtractor } from "@discord-player/extractor";
import { Player, QueryType, type SearchQueryType } from "discord-player";
import { YoutubeiExtractor } from "discord-player-youtubei";
import { Client } from "discord.js";
import { bridgeLink } from "../services/linkBridge";
import { SiteExtractor } from "../services/sites/extractor";
import { sourceSearchEngine } from "../services/sourceQueries";
import { WebAudioExtractor } from "../services/webAudio/extractor";

const QUERIES: [string, string][] = [
  ["youtube search", "daft punk one more time"],
  ["youtube link", "https://www.youtube.com/watch?v=fJ9rUzIMcZQ"],
  ["spotify track", "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"],
  ["spotify playlist", "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"],
  ["spotify artist", "https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt"],
  ["apple music", "https://music.apple.com/us/album/bohemian-rhapsody/6781024026?i=6781024437"],
  ["apple artist", "https://music.apple.com/us/artist/rick-astley/669771"],
  ["deezer artist", "https://www.deezer.com/en/artist/27"],
  ["tidal track", "https://tidal.com/browse/track/77646168"],
  ["tidal album", "https://tidal.com/browse/album/77646153"],
  ["tidal playlist", "https://tidal.com/browse/playlist/1b418bb8-90a7-4f87-901d-707993838346"],
  ["tidal artist", "https://tidal.com/browse/artist/1518"],
  ["soundcloud", "https://soundcloud.com/forss/flickermood"],
  ["soundcloud search", "lofi chill"],
  ["bandcamp track", "https://youtube-dl.bandcamp.com/track/youtube-dl-test-song"],
  ["bandcamp album", "https://blazo.bandcamp.com/album/jazz-format-mixtape-vol-1"],
  ["vimeo", "https://player.vimeo.com/video/22439234"],
  ["twitch vod", "https://www.twitch.tv/videos/1990742383"],
  ["twitch clip", "https://www.twitch.tv/monstercat/clip/MushyElegantAsparagusDendiFace"],
  ["twitch channel", "https://www.twitch.tv/monstercat"],
  ["mixcloud", "https://www.mixcloud.com/dholbach/cryptkeeper/"],
  ["mp3 file", "https://samplelib.com/mp3/sample-3s.mp3"],
  ["flac file", "https://samplelib.com/flac/sample-3s.flac"],
  ["ogg file", "https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg"],
  ["radio stream", "https://icecast.walmradio.com:8443/classic"],
  ["pls playlist", "https://r.bgp.rodeo/public/outlaw/playlist.pls"],
  ["m3u playlist", "https://www.ndr.de/resources/metadaten/audio_ssl/m3u/ndr2.m3u"]
];

function engineFor(label: string, query: string): SearchQueryType {
  if (label === "soundcloud search") return QueryType.SOUNDCLOUD_SEARCH;
  return (sourceSearchEngine(query) as SearchQueryType | null) ?? (query.startsWith("http") ? QueryType.AUTO : QueryType.YOUTUBE_SEARCH);
}

async function main() {
  const only = process.argv[2]?.toLowerCase();
  const client = new Client({ intents: [] });
  const player = new Player(client as any);
  await player.extractors.register(YoutubeiExtractor, {});
  await player.extractors.register(SoundCloudExtractor, {});
  await player.extractors.register(SiteExtractor, {});
  await player.extractors.register(WebAudioExtractor, {});

  for (const [label, query] of QUERIES) {
    if (only && !label.includes(only)) continue;
    const started = Date.now();
    const took = () => String(Date.now() - started).padStart(5);
    try {
      const bridged = await bridgeLink(query, 100);
      if (bridged?.kind === "refused") {
        console.log(`✗ ${label.padEnd(17)} ${took()}ms refused by the service: ${bridged.reason}`);
        continue;
      }
      if (bridged) {
        const songs = bridged.kind === "song" ? [bridged.song] : bridged.songs;
        const title = bridged.kind === "collection" ? `(${bridged.type ?? "playlist"} "${bridged.title}") ` : "";
        console.log(`✓ ${label.padEnd(17)} ${took()}ms ${songs.length} songs ${title}→ ${songs[0].title} — ${songs[0].artist} [${songs[0].durationSec ?? "?"} s] via bridge`);
        continue;
      }
      const result = await player.search(query, { searchEngine: engineFor(label, query) });
      const first = result.tracks[0];
      console.log(
        `${result.isEmpty() ? "✗" : "✓"} ${label.padEnd(17)} ${took()}ms ` +
          `${result.tracks.length} tracks ${result.playlist ? `(playlist "${result.playlist.title}") ` : ""}` +
          `${first ? `→ ${first.title} — ${first.author} [${first.duration}] via ${first.extractor?.identifier}` : ""}`
      );
    } catch (error) {
      console.log(`✗ ${label.padEnd(17)} ERROR ${(error as Error).message.slice(0, 160)}`);
    }
  }
  process.exit(0);
}

main();
