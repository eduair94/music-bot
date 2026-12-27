# 🎶 Bypass — hi-fi Discord music bot, and the rest of your server

**[Add to Discord](https://bypassmusicbot.com/invite?ref=github)** · [Website](https://bypassmusicbot.com/?utm_source=github&utm_medium=readme) · [Commands](https://bypassmusicbot.com/commands) · [Status](https://bypassmusicbot.com/status) · [Support server](https://discord.gg/KwKwtasGZE)

[![Servers](https://img.shields.io/endpoint?url=https%3A%2F%2Fbypassmusicbot.com%2Fapi%2Fpublic%2Fstats%3Fformat%3Dshields%26metric%3Dservers)](https://bypassmusicbot.com/status)
[![Members](https://img.shields.io/endpoint?url=https%3A%2F%2Fbypassmusicbot.com%2Fapi%2Fpublic%2Fstats%3Fformat%3Dshields%26metric%3Dmembers)](https://bypassmusicbot.com/status)
[![Status](https://img.shields.io/endpoint?url=https%3A%2F%2Fbypassmusicbot.com%2Fapi%2Fpublic%2Fstats%3Fformat%3Dshields%26metric%3Dstatus)](https://bypassmusicbot.com/status)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Join a voice channel and type `/play`. Results appear while you type.

Music comes first. Optional modules add moderation, an economy, ranks, tickets, giveaways, games and AI characters to the same bot; a server turns off the ones it doesn't want.

## Features

- **Sources:** YouTube and YouTube Music (songs, live streams, playlists), Spotify, Apple Music, Deezer and Tidal (tracks, albums, playlists and artists' top 10, matched on YouTube Music), SoundCloud, Bandcamp (tracks and albums), Vimeo, Twitch (live channels, videos and clips) and Mixcloud. Direct links to audio files (mp3, flac, wav, ogg, opus, m4a, aac), Icecast/SHOUTcast streams and M3U/PLS radios, and uploaded files. Right-click a message → *Apps → Play in voice channel*.
- **Radio and podcasts:** `/station` plays internet radio by name, country, state or genre, or a random station; `/podcast` plays a show's episodes.
- **Player card** (Components V2) under every song with buttons that never time out: previous, pause, skip, stop, queue, loop, shuffle, volume, autoplay, lyrics, save to DMs. The voice channel status shows the current song.
- **Autoplay** and **`/radio`**: related songs keep playing when the queue ends, prefetched so there's no gap.
- **24/7 mode**: stays in the channel and rejoins it after restarts (Founder, or 12 h after a vote).
- **Queue tools:** `/queue` with pages, `/playnext`, `/playnow`, `/move`, `/remove`, `/jump`, `/shuffle`, `/clear`, `/voteskip`.
- **DJ mode:** `/dj` turns on DJ-only controls and gives DJ to members or roles; DJs can `/skip force`, and a refused skip casts a vote. `/settings crossfade` fades songs in and out; `/settings player` pins the player card to one channel.
- **Scrobbling:** ListenBrainz with `/lastfm listenbrainz link`. Last.fm needs `LASTFM_API_KEY` and `LASTFM_API_SECRET` and is off without them.
- **Effects:** bass boost (3 levels), nightcore, vaporwave, 8D, karaoke and more.
- **Lyrics** for the current song or any song; installable to your own account so it works in DMs.
- **28 languages:** every member sees the bot in their Discord language, or a server picks one with `/language`.
- **Weekly Top 50:** `/settings weeklycharts` posts a country's Top 50 every Monday, with buttons to play it or start a `/guess` round.
- **Server settings:** DJ role, allowed channels, volume limits, queue size, max song length, duplicate blocking, auto-leave timer — also editable from the web dashboard.

### Feature modules

Each one lives in [`modules/`](modules/README.md) and can be turned off per server with `/settings modules` or from the dashboard. The invite asks only for what music needs; a module that needs more (Ban Members for `/ban`, Manage Channels for rooms…) says which permission is missing.

- **Community:** `/rank` cards from listening in the server, `/leaderboard` (every module's board, plus the server's last 30 days), `/match` for music taste.
- **Economy:** `/daily`, `/fish`, `/hunt`, `/mine`, `/craft`, `/quests`, `/blackjack`, `/duel`, `/rob`, a `/roles` shop and `/eco` (profile, inventory, shop, market, seasons, vault). Coins have no cash value and are never sold.
- **Games:** `/game` opens a Discord Activity with a music quiz, Higher or Lower and Finish the lyric.
- **Moderation:** `/ban`, `/kick`, `/timeout`, `/warn` and `/mod` (numbered cases, mod log, warning escalation, raid lockdown).
- **Tickets, giveaways, starboard, invites, rooms:** `/ticket`, `/giveaway`, `/starboard`, `/invites` (invite use counts) and Join to create temporary voice rooms (`/room`).
- **AI characters:** `/talk`, `/character` and `/imagine` (song ideas; images only when an image API key is set).

## Architecture

| Path | What it is |
|---|---|
| `structs/Bot.ts` | Startup and the interaction router (slash commands, autocomplete, context menus, buttons, selects, modals) |
| `structs/componentRouter.ts` | Persistent component handlers by custom-id namespace (`player:`, `queue:`, `help:`, `search:`) |
| `services/discordPlayer.ts` | discord-player setup; streams through yt-dlp with an 8 MB buffer |
| `services/playerPanel.ts` | The now-playing card, voice channel status, autoplay hooks |
| `utils/playFlow.ts` | The single play pipeline behind every way of starting music |
| `services/resume/` | Sessions saved at shutdown (and every few seconds while they play) and picked up at startup, so a deploy, restart or crash continues the music where it was cut |
| `utils/i18n.ts` | Per-request language (AsyncLocalStorage) over `locales/*.json` |
| `modules/` | Optional feature modules (moderation, economy, tickets…), one folder each; see [modules/README.md](modules/README.md) |
| `dashboard/` | Next.js website, dashboard, Patreon and vote webhooks |

More in [ARCHITECTURE.md](ARCHITECTURE.md) and [BOT_LISTING.md](BOT_LISTING.md).

## Running your own copy

Requirements: Node.js 22, FFmpeg, [yt-dlp](https://github.com/yt-dlp/yt-dlp), MongoDB and Redis. No privileged gateway intents are needed.

```sh
cp .env.example .env     # TOKEN, MONGODB_URI, REDIS_URL, ...
npm ci
npm run dev              # or: docker compose up -d --build bot dashboard
```

Checks before deploying:

```sh
npx tsc --noEmit
npm test
npx ts-node --transpile-only scripts/dryRunCommands.ts   # command payload + UI render limits
npx ts-node --transpile-only scripts/testSources.ts      # each music source resolves
```

`node scripts/translateLocales.mjs` fills keys missing from any locale with Claude (only missing keys; placeholders are verified).

## Credits

Started from [EvoBot](https://github.com/eritislami/evobot) by Erit Islami (MIT). See [LICENSE](LICENSE).
