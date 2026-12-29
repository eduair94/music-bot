/**
 * Release notes. The bot posts each entry once to the support server's
 * #changelog (newest last) and publishes it to servers that follow the channel.
 * Add a new entry at the end for every user-visible release; keep it short
 * and only about what users can see.
 */
export interface ChangelogEntry {
  version: string;
  date: string; // YYYY-MM-DD
  title: string;
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "3.0.0",
    date: "2026-11-26",
    title: "The new Bypass",
    items: [
      "**Player card with buttons** under every song: previous, pause, skip, stop, loop, shuffle, volume, autoplay, queue, lyrics and save-to-DMs. The buttons no longer stop working after two minutes.",
      "**`/play` shows YouTube results while you type**, with options to play next or search SoundCloud.",
      "**Apple Music and Deezer links** now play, including albums and playlists.",
      "**Autoplay and `/radio`**: related songs keep playing when the queue ends.",
      "**24/7 mode** keeps the bot in your channel and brings it back after restarts.",
      "**28 languages**: every member sees Bypass in their Discord language, or pick one with `/language`.",
      "**Right-click a message → Apps → Play in voice channel** to play a link or audio file.",
      "The voice channel status shows the song that's playing.",
      "Server settings (default volume, max song length, duplicates, auto-leave) now take effect.",
      "`/search`, `/rewind`, `/voteskip` and bass boost levels fixed; 25 broken or duplicate commands removed.",
      "Vote on top.gg to unlock 24/7 and studio quality for 12 hours: `/vote`."
    ]
  },
  {
    version: "3.1.0",
    date: "2026-11-26",
    title: "Boost perks and private tickets",
    items: [
      "**Boost this server to get Founder perks in Bypass** for as long as you boost: 24/7 mode, studio quality, no song-length limit and audio filters. Boosters also get priority tickets and the 💎 booster lounge.",
      "**Private tickets:** pick a topic in #tickets and Bypass opens a thread only you and staff can see.",
      "New server guide, rules screening and cleaner channels. Invite link: discord.gg/KwKwtasGZE"
    ]
  },
  {
    version: "3.2.0",
    date: "2026-11-27",
    title: "AI DJ, radio stations and server playlists",
    items: [
      "**`/ai playlist`**: describe the music (\"rainy night jazz, no vocals\") and the AI DJ builds a playlist and plays it. Save it to your collections or as a server playlist with one click.",
      "**AI radio** with `/ai radio` or `/radio prompt:`: new songs for your description keep coming, without repeats.",
      "Every server gets 3 free AI DJ requests a day; Founders and boosters get 50 and longer AI radio.",
      "**`/radio station:`**: 18 genre stations (lo-fi, rock, latin, rock en español, K-pop, jazz…) that stay on genre.",
      "**`/playlists`**: shared server playlists. DJs create, save the queue, import and edit them; everyone can play or copy them."
    ]
  },
  {
    version: "3.3.0",
    date: "2026-11-29",
    title: "Quick setup",
    items: [
      "**`/setup`** sets Bypass up in about a minute: pick who controls the music (Friends, Community or DJs only), a DJ role, the language and where commands work. You see every change before anything is saved.",
      "**⚡ Quick setup button** on the welcome message Bypass posts when it joins a server. Admins get the setup; everyone else is told to ask one.",
      "**The same setup on the web dashboard**, with the same three presets, the same summary before saving and the same undo.",
      "**Undo for 7 days:** `/setup` and the dashboard both offer \"Undo last setup\", which puts your settings and permissions back as they were.",
      "In Discord, quick setup speaks all 28 languages."
    ]
  },
  {
    version: "3.4.0",
    date: "2026-12-01",
    title: "Release alerts",
    items: [
      "**Follow your favorite artists with `/releases follow`** and Bypass DMs you when they drop a new album, single or EP.",
      "**Browser alerts:** turn them on at bypassmusicbot.com/releases to get a notification even when Discord is closed.",
      "**Server release feed:** admins pick a channel (and an optional role to ping) with `/releasefeed channel`, then add artists with `/releasefeed follow`.",
      "Every alert has a 🎧 **Play** button. Press 🔔 **Follow artist** on the player card to follow whoever is playing.",
      "Choose what you hear about per artist: albums, singles & EPs, compilations or features. See it all in `/releases list` and `/releases latest`."
    ]
  },
  {
    version: "3.5.0",
    date: "2026-12-15",
    title: "Radio, podcasts and listening together",
    items: [
      "**`/station`** plays internet radio live: type a name, or narrow the list by country and genre. The player card shows the song on air.",
      "**`/podcast`** finds a show and plays its latest episode, or pick one from the list. Add `more:` to queue the next episodes.",
      "**`/party vote`**: everyone in the voice channel votes which song plays next. **Party mode** (`/party mode`) opens a vote for every song, and **🗳️ Vote next** on the player card starts one in a tap.",
      "**Save a session:** when the music ends, 💾 saves what you played as a server playlist.",
      "**Weekly Top 50:** `/settings weeklycharts` posts this week's chart of a country to a channel every Monday, with Play and /guess buttons.",
      "Queues now hold **500 songs** by default. Founders get up to 1,000 on servers that keep the default or more, and up to 10 of their songs at a time play before the rest of the queue."
    ]
  },
  {
    version: "4.0.0",
    date: "2026-12-17",
    title: "Bypass, all in one",
    items: [
      "**More to play:** paste Tidal, Bandcamp, Vimeo, Twitch (live channels, videos and clips) or Mixcloud links in `/play`. An artist link from Spotify, Apple Music, Deezer or Tidal queues their top 10 songs.",
      "**Direct links** to audio files (mp3, flac, wav, ogg, m4a…), Icecast and SHOUTcast streams and M3U or PLS radios play too. `/station` with no name picks a random station, and the new `state:` filter narrows it down.",
      "**`/dj`**: turn on DJ-only mode and give or take DJ from members and roles, and pick with `/dj options` who else may skip (the song's requester, someone alone with Bypass, a vote). DJs can `/skip force`; for everyone else, a refused skip (`/skip` or ⏭) now casts a vote.",
      "**Crossfade** with `/settings crossfade` and a **pinned player** channel with `/settings player`, both also on the dashboard. Scrobble to ListenBrainz with `/lastfm listenbrainz`.",
      "**Moderation:** `/ban`, `/kick`, `/timeout` and `/warn` with numbered cases, a mod log, warnings that add up to a timeout or kick, and a raid lockdown (`/mod`).",
      "**Economy:** `/daily`, `/fish`, `/hunt`, `/mine`, `/craft`, `/quests`, `/blackjack`, `/duel`, `/rob`, a `/roles` shop and `/eco` for your profile, the market, seasons and your vault. Coins have no cash value and are never sold.",
      "**Community:** `/rank` cards from listening in your server, `/leaderboard` with server stats, and `/match` to compare music taste with a friend.",
      "**Server tools:** private `/ticket`s, `/giveaway`s with a fair draw, a `/starboard`, `/invites` counts and Join to create voice rooms (`/room`).",
      "**`/game`** opens a Discord Activity in your channel: music quiz, Higher or Lower and Finish the lyric.",
      "**AI characters:** `/talk` to one, make your own with `/character`, and get a song idea with `/imagine song`.",
      "Every module is optional: admins turn each one off with `/settings modules` or on the dashboard."
    ]
  },
  {
    version: "4.1.0",
    date: "2026-12-27",
    title: "Crew perks and a livelier server",
    items: [
      "**Members of this server are now crew:** a crew edition of the `/user profile` card and 20% more listening XP in every server with Bypass, plus 60 XP and 24 hours of 24/7 mode and studio quality when you arrive. Already here? Run `/user profile` once, or press the button on any ticket in #arrivals.",
      "**Tickets at the door:** whoever joins gets a drawn welcome ticket in #arrivals.",
      "**Listening level roles**, from Front Row to Headliner, follow your `/user profile` level.",
      "**Bypass AI** answers questions about the bot and about music in #ask-bypass, and gives a first answer to new #help posts.",
      "**A music poll every day** in #general, our videos in #videos, and the week in numbers in #stats.",
      "**Music Lounge** starts playing on its own when you walk in."
    ]
  },
  {
    version: "4.2.0",
    date: "2026-12-28",
    title: "The Pass: tasks, badges and card skins",
    items: [
      "**`/pass` gives you three music tasks a day and three a week.** They count by themselves while you listen in a voice channel, and pay listening XP. Everyone gets the same ones.",
      "**20 badges** to collect. Your newest three show on your `/user profile` card.",
      "**7 card skins** that come with badges and change the art on your card.",
      "**A weekly ranking** in every server that starts again each Monday, so new listeners can win too.",
      "**Fair play:** a song you add counts once you hear it, once a day. Skipped songs and a muted bot earn nothing, and minutes stop after 4 hours without any sign of you.",
      "**New Year's Encore** runs from 30 December to 4 January: one task, one badge and the Fireworks skin. After that, a Festival Weekend each month.",
      "**Bring Bypass to another server** with your own invite link and earn the Promoter badge and the Tour Bus skin.",
      "**Report a problem or suggest an idea** right from the player card when the music ends, from a song that failed, or from your pass. If we ship it, you earn the Soundcheck badge.",
      "Your pass is on the website too: bypassmusicbot.com/pass"
    ]
  },
  {
    version: "4.2.1",
    date: "2026-12-29",
    title: "Your tasks on the player card",
    items: [
      "**Today's tasks** has a button on the player card while the music plays. It opens your own pass, only for you.",
      "The player card also says who just finished a task or earned a badge, and the card at the end lists what the room earned. `/settings behavior levelups:false` hides the names."
    ]
  }
];
