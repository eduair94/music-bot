import { FOUNDER_MAX_COLLECTIONS, MAX_COLLECTION_TRACKS, MAX_COLLECTIONS_PER_USER } from "./collectionLimits";
import { JOIN_PASS_HOURS, JOIN_XP } from "./crew";
import { DEFAULT_MAX_QUEUE_SIZE, FOUNDER_MAX_QUEUE_SIZE, MAX_QUEUE_SIZE_SETTING, PRIORITY_SONGS_WAITING } from "./queueLimits";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Checked facts about Bypass, one line each, by topic. Read whole by the
 * website's assistant (dashboard/src/lib/assistant/knowledge.ts) and by the
 * official server's (services/hq/ask.ts); /llms-full.txt places each under
 * its own heading. Pure: no env reads, no dates.
 */
export const KNOWLEDGE_FACTS = {
  audio: "Audio quality: free servers stream at 128 kbps; premium, a recent vote or a support-server boost raise it to up to 256 kbps.",
  effects: "Audio filters (/effects) are free for everyone.",
  aiDj: "AI DJ (/ai): 3 uses a day per server free, 50 a day with premium.",
  unlocks: "Premium can also be unlocked by boosting the Bypass support server; a vote for Bypass gives 24/7 and up to 256 kbps for 12 hours.",
  crew: `Joining the official Discord server gives, once, ${JOIN_XP} XP and ${JOIN_PASS_HOURS} hours of 24/7 and up to 256 kbps, and for as long as you stay, a crew edition of the /user profile card and 20% more listening XP, in every server with Bypass.`,
  queue: `Queue: up to ${count(DEFAULT_MAX_QUEUE_SIZE)} songs per server by default (admins can set 1-${count(MAX_QUEUE_SIZE_SETTING)} with /settings queue); Founders can fill it to ${count(FOUNDER_MAX_QUEUE_SIZE)} songs on servers whose limit is ${count(DEFAULT_MAX_QUEUE_SIZE)} or more.`,
  priorityQueue: `Up to ${PRIORITY_SONGS_WAITING} of a Founder's songs at a time play before other listeners' waiting songs (priority queue); the rest of a long playlist goes in at the end.`,
  playlists: `Saved playlists: ${MAX_COLLECTIONS_PER_USER} per person or server free, up to ${FOUNDER_MAX_COLLECTIONS} for Founders, ${count(MAX_COLLECTION_TRACKS)} songs each.`,
  // Sources: services/sites, services/tidal.ts, services/linkBridge.ts, services/webAudio.
  sources: "Sources: /play takes song names and links from YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp (tracks and albums), Vimeo, Twitch (live channels, videos and clips) and Mixcloud. Spotify, Apple Music, Deezer and Tidal songs play the matching track from YouTube Music; their artist links queue the artist's top 10 songs. /station plays internet radio by name, country, state or genre, or a random station; /podcast plays podcast episodes. Direct links to audio files (mp3, flac, wav, ogg, opus, m4a, aac), Icecast or SHOUTcast streams and M3U or PLS radios play too.",
  notSupported: "Not supported: Newgrounds links (the site blocks it), Tidal mixes, DRM-protected Vimeo videos. Last.fm scrobbling is not available; ListenBrainz scrobbling is (/lastfm listenbrainz link with the user token from listenbrainz.org).",
  controls: "Music controls: /dj turns on DJ-only mode and gives or takes DJ from members and roles; /skip force skips at once for DJs and admins; a /skip or ⏭ that the server's rules refuse casts a skip vote instead; /settings crossfade fades each song in and out (0-12 seconds); /settings player pins the player card to one channel. Crossfade and the pinned player are also in the dashboard's Settings.",
  // Feature modules: modules/registry.ts, one switch each (GuildSettings.disabledModules).
  modules: "Feature modules (optional and free; admins turn each one off with /settings modules or in the dashboard's Settings): community (/rank, /leaderboard with server stats, /match); economy (/daily, /fish, /hunt, /mine, /craft, /quests, /blackjack, /duel, /rob, the /roles shop, /eco for profile, inventory, shop, market, seasons and vault; coins have no cash value and are never sold); games (/game opens a Discord Activity with a music quiz, Higher or Lower and Finish the lyric); moderation (/ban, /kick, /timeout, /warn and /mod: numbered cases, mod log, warning escalation, raid lockdown); tickets (/ticket); giveaways (/giveaway); starboard (/starboard); invites (/invites counts invite uses); temporary voice rooms (/room); AI characters (/talk, /character, /imagine song for a song idea in text).",
  permissions: "Permissions: the invite asks only for what music needs, never Administrator or moderation permissions. A module that needs more, such as Ban Members for /ban or Manage Channels for rooms, says which permission is missing.",
} as const;
