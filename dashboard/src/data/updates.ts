/**
 * What got better in Bypass, one line per improvement, newest first.
 *
 * /changelog shows this list and the bot posts each new line in #changelog of
 * the official server (services/hq/updates.ts reads /api/public/updates), so
 * whoever ships something people can notice adds its line here, in the same
 * commit. It lives in dashboard/ on purpose: a line never restarts the bots.
 * Big releases also get an entry in shared/changelog.ts.
 *
 * Write what a person using Bypass gets, in plain English: no file names, no
 * server names, no internal numbers. `id` is never reused or changed; `date`
 * is the day it ships (UTC). A line older than 3 days is not posted on Discord.
 */
export type UpdateKind = "new" | "fix" | "better";

export interface Update {
  id: string;
  date: string; // YYYY-MM-DD
  kind: UpdateKind;
  /** One or two sentences, at most 240 characters. `code` and **bold** work. */
  text: string;
}

export const UPDATES: readonly Update[] = [
  { id: "artist-first-uploads", date: "2027-01-01", kind: "better", text: "Bypass finds the right upload on YouTube for more songs, and picks the studio recording over a live one of the same length." },
  { id: "refused-video-sooner", date: "2027-01-01", kind: "better", text: "When YouTube won't play a video (age limit, removed, blocked), Bypass finds the same song in another upload in a few seconds." },
  { id: "no-karaoke-covers", date: "2027-01-01", kind: "fix", text: "Songs from Spotify, Apple Music and Deezer links no longer turn into a karaoke or tribute version." },
  { id: "playlist-help-shortcuts", date: "2027-01-01", kind: "better", text: "Open Playlists in `/help` to save your queue, import songs or play a saved list. DJs can also create shared playlists there." },
  { id: "station-pick-answers", date: "2026-12-31", kind: "better", text: "`/station` without a name now picks a station that is on the air. It checks a few and skips the ones that do not answer." },
  { id: "apple-playlists", date: "2026-12-31", kind: "fix", text: "You can queue or import a public Apple Music playlist by pasting its link." },
  { id: "smoother-playback", date: "2026-12-31", kind: "fix", text: "Music plays more smoothly when several servers listen at once. With effects off, Bypass no longer adds reverb or compression." },
  { id: "helper-cant-enter", date: "2026-12-30", kind: "fix", text: "When Bypass 2, 3 or 4 can't enter your voice channel, the reply names the channel and says which bot to let in and how." },
  { id: "radio-offers-stations", date: "2026-12-30", kind: "better", text: "`/radio` with nothing playing now offers its stations: pick one and the music starts." },
  { id: "german-stations", date: "2026-12-30", kind: "fix", text: "More radio stations play with `/station`, among them bigFM, RADIO BOB, 90s90s, 80s80s and Klassik Radio." },
  { id: "feedback-reply-email", date: "2026-12-30", kind: "better", text: "Signed in on the website, the feedback form already has your email in the reply field. You can change it or remove it." },
  { id: "live-stats-changelog", date: "2026-12-29", kind: "new", text: "This changelog: every improvement is listed at bypassmusicbot.com/changelog and in our Discord server, where live counters now show servers, hours and songs played." },
  { id: "helper-slow-song", date: "2026-12-29", kind: "better", text: "When Bypass 2, 3 or 4 takes your song and it is slow to load, the reply says so instead of showing it as playing." },
  { id: "command-search-words", date: "2026-12-29", kind: "better", text: "The command search on the website understands several words, missing accents and full-width letters." },
  { id: "bandcamp-back", date: "2026-12-29", kind: "fix", text: "Bandcamp songs and albums play again." },
  { id: "playlists-answer-in-time", date: "2026-12-29", kind: "fix", text: "`/playlists` copy and import no longer show as failed when they take a few seconds." },
  { id: "slow-song-notice", date: "2026-12-29", kind: "better", text: "`/play` tells you when a song needs longer than usual to load." },
  { id: "next-song-ahead", date: "2026-12-29", kind: "better", text: "Shorter silences between songs when YouTube is slow: the next song is fetched while the current one plays." },
  { id: "skip-memory", date: "2026-12-29", kind: "fix", text: "Skipping a lot of songs no longer makes the bot use more and more memory." },
  { id: "tasks-on-player-card", date: "2026-12-29", kind: "new", text: "The player card has a button to today's tasks and shows who just finished one or earned a badge." },
  { id: "asked-over-autoplay", date: "2026-12-28", kind: "better", text: "A song you ask for starts at once instead of waiting for autoplay's song to end." },
  { id: "full-channel-notice", date: "2026-12-28", kind: "fix", text: "If your voice channel is full, Bypass says so right away and starts your song when a place opens." },
  { id: "spotify-podcast-links", date: "2026-12-28", kind: "fix", text: "A Spotify podcast link plays that very episode, or tells you why it can't." },
  { id: "cjk-arabic-titles", date: "2026-12-28", kind: "fix", text: "Titles in Japanese, Chinese and Arabic are no longer cut along the top on the website." },
  { id: "trial-end-summary", date: "2026-12-28", kind: "better", text: "When the free day of 24/7 mode ends, the notice tells how much music your server had and how to keep it on." },
  { id: "open-your-server", date: "2026-12-28", kind: "better", text: "After you add the bot, the website takes you straight to your own server." },
  { id: "music-back-sooner", date: "2026-12-27", kind: "better", text: "After an update the music comes back in about half the time, and it now survives a crash too." },
  { id: "buttons-fit-phones", date: "2026-12-27", kind: "fix", text: "The install button fits phone screens in every language." },
  { id: "waits-for-channel", date: "2026-12-26", kind: "new", text: "If Bypass can't enter your voice channel, it says what is missing and starts your song by itself once it can." },
  { id: "slow-commands-answered", date: "2026-12-26", kind: "fix", text: "Music commands always answer in time, so nobody has to type them twice." },
  { id: "second-ai-playlist", date: "2026-12-25", kind: "better", text: "A second AI playlist plays right away instead of waiting behind the first." },
  { id: "hidden-youtube-links", date: "2026-12-25", kind: "fix", text: "More YouTube links play, and one that can't says why." },
  { id: "soundcloud-sound", date: "2026-12-24", kind: "fix", text: "SoundCloud songs play with sound again." },
  { id: "channel-album-links", date: "2026-12-24", kind: "new", text: "Channel, album and stream links play, and a link never plays the wrong song." },
  { id: "outside-voice-wait", date: "2026-12-23", kind: "new", text: "Ask for a song before joining voice: Bypass waits up to 10 minutes and starts when you arrive." },
  { id: "player-controls-return", date: "2026-12-23", kind: "fix", text: "The player buttons come back if their message or channel was deleted." },
  { id: "assistant-chats", date: "2026-12-22", kind: "new", text: "The website assistant keeps your chats after a reload and accepts images." },
  { id: "long-songs", date: "2026-12-22", kind: "fix", text: "Songs and episodes longer than an hour play to the end." },
  { id: "youtube-mixes", date: "2026-12-22", kind: "fix", text: "YouTube Mix links play." },
  { id: "first-voice-connection", date: "2026-12-22", kind: "fix", text: "A voice connection that gets stuck at the start recovers within seconds." },
  { id: "private-spotify-playlist", date: "2026-12-19", kind: "better", text: "A private Spotify playlist says that it is private instead of \"Nothing found\"." },
];
