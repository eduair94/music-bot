# Music Bot Commands Checklist

This document tracks all expected commands from the Jockie Music API compared against our implementation.

**Legend:**
- [x] = Implemented
- [ ] = Not implemented
- ⭐ = Premium feature

---

## Meta Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `clean` | Clean bot messages | NEW - Implemented |
| [x] | `premium` | Premium information | Implemented |
| [x] | `leaderboard` | View the leaderboard | Implemented |
| [x] | `vote` | Vote for the bot | Implemented |
| [x] | `faq` | Frequently asked questions | Implemented |
| [x] | `invite` | Get bot invite link | Implemented |
| [x] | `setup` | Setup the bot | Implemented |
| [x] | `support` | Get support server link | NEW - Implemented |
| [x] | `tip` | Tip information | Implemented |
| [x] | `help` | Get help with commands | Implemented |
| [x] | `categories` | List command categories | Implemented |
| [x] | `changelogs` | View changelogs | Implemented |
| [x] | `about` | About the bot | NEW - Implemented |
| [x] | `dashboard` | Dashboard link | NEW - Implemented |
| [x] | `ping` | Check bot latency | Implemented |
| [x] | `shards` | View shard information | Implemented |
| [x] | `stats` | Bot statistics | Implemented |

---

## Playback Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `autoplay` | Toggle autoplay mode | Implemented |
| [x] | `play` | Play a track | Implemented |
| [x] | `playrecent` | Play recently played tracks | Implemented |
| [x] | `radio` | Endless radio: `song`, genre `station` (18), or AI `prompt`; no option = from the current song | Implemented (radio.ts, services/radio.ts) |
| [x] | `station` | Internet radio station, live: `name` (autocomplete), optional `country`, `genre` and `state`; no name = a random station | Implemented (station.ts, services/stations/): radio-browser.info, https streams that passed the directory's last check only; panel shows the song on air (ICY) |
| [x] | `podcast` | Podcast episode: `show` (autocomplete, iTunes directory), `episode` (autocomplete from the feed; latest when left out), `more` (1-10 following episodes) | Implemented (podcast.ts, services/podcasts/): seekable; feeds cached 10 min |
| [x] | `ai playlist` | AI DJ: playlist from a description, queued, with save buttons | ⭐ Implemented (ai.ts) — 3/day free trial per server, 50/day premium |
| [x] | `ai radio` | Endless AI radio for a description | ⭐ Implemented (ai.ts) — short sessions on the free trial |
| [x] | `resume session` | Resume a previous session | |
| [x] | `join` | Join voice channel | Implemented |
| [x] | `leave` | Leave voice channel | Implemented |
| [x] | `album search` | Search and queue an album | Implemented (albumsearch.ts) |
| [x] | `playlist search` | Search and queue a playlist | Implemented (playlistsearch.ts) |
| [x] | `search` | Search for a track | Implemented |
| [x] | `insert` | Insert track after current | Implemented |
| [x] | `playleave` | Queue track and leave after | Implemented |
| [x] | `playselect` | Select and queue from playlist | Implemented (playselect.ts) |
| [x] | `playsingle` | Queue single track from playlist | Implemented (playsingle.ts) |
| [x] | `playnow` | Play track immediately | Implemented |
| [x] | `playnext` | Add track as next in queue | Implemented |

---

## Track State Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `backward` | Wind track backwards | Implemented |
| [x] | `endtime` | Set end position of track | Implemented |
| [x] | `forward` | Wind track forwards | Implemented |
| [x] | `pause` | Pause current track | Implemented |
| [x] | `resume` | Resume playback | Implemented |
| [x] | `starttime` | Set start position of track | Implemented |
| [x] | `volume` | Change volume | Implemented |
| [x] | `seek` | Wind to position in track | Implemented |
| [x] | `wind` | Wind to desired position | NEW - Implemented (wind.ts) |

---

## Queue State Commands

*Queue limit: 500 songs per server by default; admins set 1-1,000 with `/settings queue`. Founders can fill a queue to 1,000 songs on servers whose limit is 500 or more (a lower limit an admin chose wins). A song that doesn't fit is refused with how to raise the limit; a playlist that only partly fits says "Added N of M songs". Founders' normal adds join the priority queue: up to 10 of a Founder's songs at a time go ahead of other listeners' waiting songs, in the order they were added, and the rest of a longer playlist goes in at the end (`utils/queueOrder.ts`); `/playnext` and `/playnow` keep their meaning.*

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `reverse` | Reverse the queue | Implemented |
| [x] | `shuffle` | Shuffle the queue | Implemented |
| [x] | `sort` | Sort the queue | Implemented |
| [x] | `massmove` | Move multiple tracks | Implemented |
| [x] | `move` | Move a track | Implemented |
| [x] | `swap` | Swap two tracks | Implemented |
| [x] | `reorder` | Order queue by option | Implemented (reorder.ts) |

### Index Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `next` | Go to next track | Implemented |
| [x] | `previous` | Go to previous track | Implemented |
| [x] | `skip` | Skip current track | Implemented. Members the "skip" rule keeps out vote instead (same ballot as `voteskip`); `force:` = DJs/admins only, no vote, turns a song loop off (services/voteSkip.ts) |
| [x] | `skipto` | Skip to specific track | Implemented (also `jump`) |
| [x] | `voteskip` | Vote to skip | Implemented |
| [x] | `party vote` | The voice channel votes the next song: up to 4 on the ballot (next in queue, related songs, nominations with `song:`), one changeable vote per listener, winner moved/added to play next 20 s before the song ends | Implemented (party.ts, services/partyVote.ts) — also the 🗳️ Vote next button on the player card |
| [x] | `party mode` | Party mode: a vote for every song while 2+ people listen; `liveseconds` sets how long votes on live streams stay open | Implemented (party.ts) — server setting, "settings" rule |

### Repeat Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `restart` | Restart the queue | Implemented |
| [x] | `repeat` | Unified repeat command | NEW - Implemented (repeat.ts with current/queue/disable/status) |
| [x] | `loop` | Repeat current track | Implemented (repeat current) |
| [x] | `repeat disable` | Disable repeating | Implemented (repeatdisable.ts) |
| [x] | `loopqueue` | Repeat the queue | Implemented (repeat queue) |
| [x] | `rewind` | Rewind current track | Implemented |

### Options Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `select random` | Select tracks randomly | Implemented (selectrandom.ts) |
| [x] | `remove after played` | Remove tracks after played | Implemented (removeafterplayed.ts) |
| [x] | `shuffle repeat` | Shuffle on repeat | Implemented (shufflerepeat.ts) |

### Remove Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `clear` | Remove all tracks | Implemented |
| [x] | `mass remove` | Remove multiple tracks | NEW - Implemented (massremove) |
| [x] | `remove` | Remove a track | Implemented |
| [x] | `remove absent` | Remove absent users' tracks | Implemented (removeabsent) |
| [x] | `removecurrent` | Remove current track | Implemented |
| [x] | `removeduplicates` | Remove duplicate tracks | Implemented (removedupes) |
| [x] | `remove keyword` | Remove by keyword | Implemented (removekeyword) |
| [x] | `removelast` | Remove last track | Implemented |
| [x] | `removerange` | Remove range of tracks | Implemented |
| [x] | `remove user` | Remove user's tracks | NEW - Implemented (removeuser) |

---

## Information Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `nextup` | Info about next track | Implemented |
| [x] | `nowplaying` | Current track info | Implemented |
| [x] | `queue` | List full queue | Implemented |
| [x] | `queueinfo` | Queue information | Implemented |
| [x] | `history` | Recently played tracks | Implemented |
| [x] | `recentlyplayed` | View recently played tracks | NEW - Implemented (recentlyplayed.ts) |
| [x] | `requested` | Tracks by user | NEW - Implemented |
| [x] | `save` | Save song to DMs | Implemented |
| [x] | `grab` | DM yourself the current track | Implemented |
| [x] | `length` | Show queue duration | Implemented |
| [x] | `session information` | Session info | Implemented (sessioninfo.ts) |
| [x] | `session statistics` | Session stats | Implemented (sessionstats.ts) |
| [x] | `upcoming` | List upcoming tracks | NEW - Implemented |

### Genius Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `album info` | Album information | Implemented (albuminfo.ts) |
| [x] | `artist info` | Artist information | Implemented (artistinfo.ts) |
| [x] | `lyrics` | Get song lyrics | Implemented |
| [x] | `searchlyrics` | Search by lyrics | NEW - Implemented |
| [x] | `song info` | Song information | Implemented (songinfo.ts) |
| [x] | `top songs` | Get top songs | Implemented (topsongs.ts) |

---

## Profile Commands (listener levels)

XP for every minute listened in a voice channel where a Bypass bot plays (deafened members and bots earn none), capped at 240 a day, +3 per requested song (60 a day), and a streak bonus on the first listen of each day. Design: `docs/superpowers/specs/2026-12-16-listener-levels-design.md`.

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `user profile [target]` | Listening card image: level, tier stamp, XP bar, top artists as a festival lineup, hours, songs, day streak, top genre | Genre panel from an AI-made pack (`assets/profile`); artists sorted into genres by Claude Haiku, cached in `artistgenres`. Server and global rank, streak reminder and premium tier under the card |
| [x] | `user poster` | Personal AI poster on the card, from level 10 | OpenAI image API, Venice as the last fallback (`services/ai/images.ts`); off until `OPENAI_API_KEY` or `VENICE_API_KEY` is set. One per 14 days or per new tier; `LEVELS_POSTER_MONTHLY_CAP` (default 60) |
| [x] | `user leaderboard` | This server's top 10 listeners by XP | `listenerguildxp` |
| [x] | `rank [member]` | Server rank card: level and tier from XP earned in this server, place among its listeners, lineup and genre panel from the last 30 days here | Module `community` (`modules/community`). Lineup = minutes listened per artist here (`communitylisteningdays`) + requests (`playhistory`) |
| [x] | `leaderboard [board] [page]` | Every module's board (listening XP, guess-the-song points, coins…), 10 a page up to the top 100, the caller's own place at the bottom; board `server` = the last 30 days: hours, listeners, top listeners/songs/artists, busiest day and hour, voice channels | Boards register in `structs/leaderboards.ts`; picker = autocomplete + menu in the reply. Others pressing get their own private copy |
| [x] | `match <member>` | Taste match with another member: score, artists/genres/songs in common, a verdict | Score = mean of artist overlap and genre overlap (sum of the smaller share per artist / genre), last 30 days in this server only; needs ~15 min of listening or requests each |
| [x] | `settings behavior levelups:` | Level-up posts in the music channel on/off | Posts are deleted after 2 minutes; the post's button turns them off too (Manage Server) |

--------|---------|-------------|-------|
| [x] | `profile` | View profile | Implemented |
| [x] | `profile set server visibility` | Set server visibility | Implemented (profilesettings.ts) |
| [x] | `profile set avatar background` | Set avatar background | Implemented (profilesettings.ts) |
| [x] | `profile set avatar border` | Set avatar border | Implemented (profilesettings.ts) |
| [x] | `profile set avatar shape` | Set avatar shape | Implemented (profilesettings.ts) |
| [x] | `profile set background` | Set profile background | ⭐ Implemented (profilesettings.ts) |
| [x] | `profile set color` | Set profile color | ⭐ Implemented (profilesettings.ts) |
| [x] | `profile set privacy` | Set privacy settings | Implemented (profilesettings.ts visibility) |
| [x] | `profile set visibility` | Set visibility | Implemented (profilesettings.ts) |

---

## Collection Commands (Playlists)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `collections clone` | Clone a collection | Implemented (subcommand) |
| [x] | `collections delete` | Delete a collection | Implemented (subcommand) |
| [x] | `collection import` | Import playlist | ⭐ Implemented (importplaylist.ts) |
| [x] | `collections merge` | Merge collections | Implemented (subcommand) |
| [x] | `collections list` | List collections | Implemented (subcommand) |
| [x] | `collections create` | Create collection | Implemented (subcommand) |
| [x] | `collections save` | Save queue as collection | Implemented (subcommand) |
| [x] | `collections load` | Load/play collection | Implemented (subcommand) |

### Server playlists (`/playlists`, DJs edit, everyone plays)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `playlists list` / `view` / `play` | Browse and queue the server's playlists | Implemented (playlists.ts) |
| [x] | `playlists create` / `save` / `add` / `remove` / `rename` / `delete` / `import` | Manage server playlists | DJ role or server admin |
| [x] | `playlists copy` | Copy a server playlist into your collections | Implemented |

When the music ends after 3 or more songs, the ended player card has 💾 **Save as server playlist**: it saves the songs that played (not what was left in the queue) as "Session <date>", with the same DJ rule as `playlists save`.

### Connected accounts (`/library`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `library accounts` | Show connected Spotify / YouTube accounts | Hidden until OAuth is configured (docs/connected-accounts.md) |
| [x] | `library play` | Play your own playlist or liked songs | Spotify: only playlists you own or collaborate on |
| [x] | `library import` | Save one of your playlists as a collection | |

### Share Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `collections clone` | Copy from share code | Implemented (subcommand) |
| [x] | `collections share` | Create share code | Implemented (subcommand) |
| [x] | `collections unshare` | Remove share code | Implemented (subcommand) |
| [x] | `collection share codes` | List share codes | Implemented (sharecodes.ts) |
| [x] | `collections view` | View by share code | Implemented (subcommand) |

### Update Subcommands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `collections rename` | Rename collection | Implemented (subcommand) |
| [x] | `collection add` | Add tracks to collection | Implemented (subcommand) |
| [x] | `collection add current` | Add current to collection | Implemented (addcurrent subcommand) |
| [x] | `collection add unique` | Add unique tracks | Implemented (addunique.ts) |
| [x] | `collection remove` | Remove from collection | Implemented (subcommand) |

---

## Release Alert Commands

Follow Spotify artists and get told when they release new music (DM, browser push, or a server channel).

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `releases follow` | Follow an artist (autocomplete or Spotify link) | Personal; works in DMs and user installs |
| [x] | `releases unfollow` | Stop following an artist | Autocomplete over your follows |
| [x] | `releases list` | Followed artists, latest release, per-artist filters, mute | Paged, DM on/off toggle |
| [x] | `releases latest` | New music from followed artists (30 days) | |
| [x] | `releases alerts` | Turn release DMs on or off | Browser alerts: dashboard /releases |
| [x] | `releasefeed channel` | Set the server feed channel and optional ping role | Manage Server + `settings` permission rule; posts a test card |
| [x] | `releasefeed follow` / `unfollow` | Add or remove server feed artists (max 50) | |
| [x] | `releasefeed list` / `test` / `off` | Show the feed, post a test card, pause | Shows missing channel permissions |

Player card: 🔔 **Follow artist** follows the playing song's artist. Alert cards: 🎧 Play, Spotify link, Follow (channel) or Mute (DM).

## Social Commands

Both are hidden until configured (see `docs/connected-accounts.md` and `.env.example`).

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `lastfm link` / `unlink` | Link or unlink Last.fm (web auth on the site) | Needs `LASTFM_API_KEY`, `LASTFM_API_SECRET`, `LINKED_ACCOUNTS_KEY` |
| [x] | `lastfm status` / `scrobbling` | Show the link; pause or resume scrobbling | Scrobbles linked, undeafened listeners: half the song or 4 min, never under 30 s or live |
| [x] | `lastfm listenbrainz link <token>` | Link ListenBrainz with the user token from listenbrainz.org/settings | Needs only `LINKED_ACCOUNTS_KEY`; the token is checked with ListenBrainz and stored encrypted |
| [x] | `lastfm listenbrainz unlink` / `status` | Forget the token; show the linked account | Same rules as Last.fm; a reset token marks the link broken and DMs the user once |
| [x] | `follow start` | Listen along: play what you play on Spotify, in your voice channel | Needs an instance in `PRESENCE_INTENT_INSTANCES` in the server; the primary hands it over |
| [x] | `follow stop` | Stop listening along | Also ends on leaving voice, 2 min with Spotify paused, or anyone queuing music |

## Game Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `games` | List your games | Implemented |
| [x] | `guess the song` | Play guess the song | Implemented (guesssong.ts) |
| [x] | `leaderboard games` | Game leaderboard | Implemented (gameleaderboard.ts) |
| [x] | `game [which]` | Music games Activity: music quiz, Higher or Lower, Finish the lyric | Module `games`, see Feature Module Commands |

---

## Settings Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `settings` | View all settings | Implemented |
| [x] | `settings reset` | Reset all settings | Implemented (setsettings.ts reset) |
| [x] | `settings crossfade seconds:` | Each song fades in over its first and out over its last N seconds (0-12, 0 = off) | services/crossfade: PCM gain stage after discord-player's DSP (`onAfterCreateStream`), position from the player's seeker; short songs fade over at most a quarter; a song that runs past its stated length goes back to full volume after 1 s |
| [x] | `settings player channel: off:` | Pin the player panel to one channel, edited in place for every song | `/nowplaying` elsewhere answers with a private copy; `off` = follow the session's channel again (services/panelPlacement.ts) |
| [x] | `settings weeklycharts` | Post a country's Top 50 in a channel every Monday | Manage Server + `settings` rule; `channel`, `country` (default: server language), `off`. Post has Play the Top 50, Start a /guess round, Full chart; deletes itself before the next one. First post: the next Monday 16:00 UTC slot. Removed when the channel is deleted, after 2 weeks in a row without access, or by `settings reset` |

Feedback: when the music ends (queue finished or stopped) after at least 30 s of music, the ended player card asks "How did it sound?" 👍/👎 (once a week per server). Servers that joined 2-4 days ago and played a song get one "Quick question" card in the channel the welcome card uses (👍, 👎, Suggest something), unless they turned off announcements or tips; it deletes itself after a week. The two questions never land in a server on the same day, and each member gives one rating per card. Answers land with `/feedback`'s in the staff feedback channel and /admin → Feedback.

### Track Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set max track length` | Set max track length | Implemented (limits.ts track max) |
| [x] | `set min track length` | Set min track length | Implemented (limits.ts track min) |

### Vote Skip Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set vote skip` | Enable/disable vote skip | Implemented (setsettings.ts voteskip) |
| [x] | `set vote skip percentage` | Set vote percentage | Implemented (setsettings.ts voteskip) |

### Playlist Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set max playlist length` | Set max playlist length | Implemented (limits.ts playlist maxlength) |
| [x] | `set max playlist tracks` | Set max playlist tracks | Implemented (limits.ts playlist maxtracks) |

### User Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set max user tracks` | Set max user tracks | Implemented (limits.ts user maxtracks) |
| [x] | `set max user tracks length` | Set max user length | Implemented (limits.ts user maxlength) |

### Announce Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set text announce` | Enable text announcements | Implemented (announceconfig.ts text toggle) |
| [x] | `set text announce auto delete` | Auto-delete announcements | Implemented (announceconfig.ts text autodelete) |
| [x] | `set text announce extended` | Extended announcements | Implemented (announceconfig.ts text extended) |
| [x] | `set stage announce` | Stage announcements | Implemented (announceconfig.ts stage toggle) |
| [x] | `set stage announce template` | Stage template | Implemented (announceconfig.ts stage template) |
| [x] | `set voice status announce` | Voice status updates | Implemented (announceconfig.ts voice toggle) |
| [x] | `set voice status announce template` | Status template | Implemented (announceconfig.ts voice template) |
| [x] | `set voice status announce default status` | Default status | Implemented (announceconfig.ts voice default) |
| [x] | `set voice announce` | Voice announcements | Implemented (voiceannounce.ts) |

### Default Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set default autoplay` | Default autoplay | Implemented (defaults.ts autoplay) |
| [x] | `set default repeat queue` | Default repeat | Implemented (defaults.ts repeatqueue) |
| [x] | `set default select random` | Default random | Implemented (defaults.ts selectrandom) |
| [x] | `set default shuffle repeat` | Default shuffle repeat | Implemented (defaults.ts shuffle) |
| [x] | `set default remove after played` | Default remove | Implemented (defaults.ts removeafterplayed) |
| [x] | `set default volume` | Default volume | Implemented (setsettings.ts defaultvolume) |

### Search Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `set search type` | Default search type | Implemented (searchtype.ts) |

### Blacklist Settings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `blacklist author` | Blacklist by author | Implemented (subcommand) |
| [x] | `blacklisted authors` | View blacklisted authors | Implemented (list subcommand) |
| [x] | `unblacklist author` | Remove author blacklist | Implemented (removeauthor subcommand) |
| [x] | `blacklist title` | Blacklist by title | Implemented (subcommand) |
| [x] | `blacklisted titles` | View blacklisted titles | Implemented (list subcommand) |
| [x] | `unblacklist title` | Remove title blacklist | Implemented (removetitle subcommand) |

---

## Permission Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `permission allow` | Allow permission | Implemented (permissions.ts subcommand) |
| [x] | `permission deny` | Deny permission | Implemented (permissions.ts subcommand) |
| [x] | `permissions` | View permissions | Implemented (permissions.ts) |
| [x] | `permissions allow all` | Allow all permissions | Implemented (permissions.ts subcommand) |
| [x] | `permissions deny all` | Deny all permissions | Implemented (permissions.ts subcommand) |
| [x] | `permissions reset` | Reset permissions | Implemented (permissions.ts subcommand) |
| [x] | `dj status` | DJ-only mode on/off, DJ roles, DJs by name, whether you are one | Everyone (dj.ts, shared/djMode.ts) |
| [x] | `dj mode enabled:` | DJ-only mode: skip, stop, queue edits, volume, seek, loop, shuffle, effects need a DJ | `settings` rule. Same rules as the dashboard's permission editor; admins always pass, requester/alone/vote-skip exemptions as configured |
| [x] | `dj give` / `dj take` | Make a member a DJ by name (allow list of every DJ control) or stop it | `settings` rule |
| [x] | `dj role add: remove:` | Add/remove DJ roles; no option lists them | `settings` rule; removing the legacy `settings djrole` role clears it too |

---

## Owner Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `claim ownership` | Claim session ownership | Implemented (ownership.ts subcommand) |
| [x] | `claim` | Claim session ownership (standalone) | NEW - Implemented (claim.ts) |
| [x] | `rebind` | Update announce channel | Implemented |
| [x] | `transfer ownership` | Transfer ownership | Implemented (ownership.ts subcommand) |
| [x] | `transfer` | Transfer ownership (standalone) | NEW - Implemented (transfer.ts) |

---

## Prefix Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `prefix list` | List prefixes | Implemented (prefix.ts) |
| [x] | `prefix server add` | Add server prefix | Implemented (prefix.ts) |
| [x] | `prefix server remove` | Remove server prefix | Implemented (prefix.ts) |
| [x] | `prefix server reset` | Reset server prefixes | Implemented (prefix.ts) |
| [x] | `prefix server set` | Set server prefix | Implemented (prefix.ts) |
| [x] | `prefix self add` | Add personal prefix | Implemented (selfprefix.ts add) |
| [x] | `prefix self combine` | Combine prefixes | Implemented (selfprefix.ts combine) |
| [x] | `prefix self remove` | Remove personal prefix | Implemented (selfprefix.ts remove) |
| [x] | `prefix self reset` | Reset personal prefixes | Implemented (selfprefix.ts reset) |
| [x] | `prefix self set` | Set personal prefix | Implemented (selfprefix.ts set) |

---

## Server Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `announce channel reset` | Reset announce channel | Implemented (announcer.ts reset) |
| [x] | `announce channel set` | Set announce channel | Implemented (announcer.ts channel) |
| [x] | `auto delete toggle` | Toggle auto-delete | Implemented (autodelete.ts) |
| [x] | `24/7` | 24/7 mode | ⭐ Implemented (247.ts) |
| [x] | `lock` | Lock session | Implemented |
| [x] | `multi bot ownership` | Multi-bot ownership | Implemented (serverconfig.ts multibotownership) |
| [x] | `preferred bots server` | Preferred bots | Implemented (serverconfig.ts preferredbots) |
| [x] | `dashboard statistics access` | Dashboard access | Implemented (serverconfig.ts dashboardaccess) |
| [x] | `page replace delete toggle` | Page replace delete | Implemented (serverconfig.ts pagereplacedelete) |
| [x] | `page delete toggle` | Page delete toggle | Implemented (serverconfig.ts pagedelete) |
| [x] | `timeout set` | Set timeout | Implemented (timeout.ts) |
| [x] | `timeouts` | View timeouts | Implemented (timeout.ts view) |

### Session Mode Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `session mode` | View session mode | Implemented (sessionmode.ts view) |
| [x] | `permission mode set` | Set permission mode | Implemented (sessionmode.ts permission) |
| [x] | `properties combine mode set` | Properties combine mode | Implemented (sessionmode.ts combine) |
| [x] | `properties mode set` | Properties mode | Implemented (sessionmode.ts properties) |
| [x] | `session mode set` | Set session mode | Implemented (sessionmode.ts set) |

### Command Availability

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `command disable all` | Disable all commands | Implemented (`/settings commands everything:off`) |
| [x] | `command disable` | Disable command | Implemented (`/settings commands disable`) |
| [x] | `disabled commands` | View disabled commands | Implemented (disabledcommands.ts) |
| [x] | `command enable all` | Enable all commands | Implemented (`/settings commands everything:on`) |
| [x] | `command enable` | Enable command | Implemented (`/settings commands enable`) |
| [x] | `command toggle` | Toggle command | Implemented (commandtoggle.ts) |

### Channel Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `text channel set delete original` | Text delete original | Implemented (textchannelconfig.ts deleteoriginal) |
| [x] | `text channel disable` | Disable text channel | Implemented (channels.ts text disable) |
| [x] | `text channel disable all` | Disable all text | Implemented logic in disable |
| [x] | `text channel enable` | Enable text channel | Implemented (channels.ts text enable) |
| [x] | `text channel enable all` | Enable all text | Implemented (channels.ts text enableall) |
| [x] | `text channel set message` | Set disabled message | Implemented (textchannelconfig.ts message) |
| [x] | `text channel set notify type` | Set notify type | Implemented (textchannelconfig.ts notifytype) |
| [x] | `text channel set thread policy` | Thread policy | Implemented (textchannelconfig.ts threadpolicy) |
| [x] | `text channel view` | View text channels | Implemented (channels.ts text view) |
| [x] | `voice channel disable` | Disable voice channel | Implemented (channels.ts voice disable) |
| [x] | `voice channel disable all` | Disable all voice | Implemented logic in disable |
| [x] | `voice channel enable` | Enable voice channel | Implemented (channels.ts voice enable) |
| [x] | `voice channel enable all` | Enable all voice | Implemented (channels.ts voice enableall) |
| [x] | `voice channel set message` | Set disabled message | Implemented (voicechannelconfig.ts message) |
| [x] | `voice channel view` | View voice channels | Implemented (channels.ts voice view) |

---

## User Commands

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `auto correct toggle` | Toggle auto-correct | Implemented (userprefs.ts autocorrect) |
| [x] | `preferred bots` | Set preferred bots | Implemented (userprefs.ts preferredbots) |
| [x] | `volume automatic toggle` | Auto volume toggle | Implemented (userprefs.ts volumeautomatic) |

---

## Custom Mappings

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `mappings add` | Add custom mapping | Implemented (mappings.ts) |
| [x] | `mappings clear` | Clear mappings | Implemented (mappings.ts) |
| [x] | `mappings list` | List mappings | Implemented (mappings.ts) |
| [x] | `mappings remove` | Remove mapping | Implemented (mappings.ts) |
| [x] | `mappings server add` | Add server mapping | Implemented (mappings.ts) |
| [x] | `mappings server clear` | Clear server mappings | Implemented (mappings.ts) |
| [x] | `mappings server list` | List server mappings | Implemented (mappings.ts) |
| [x] | `mappings server remove` | Remove server mapping | Implemented (mappings.ts) |

---

## Custom Aliases

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `alias add` | Add alias | Implemented (alias.ts subcommand) |
| [x] | `alias clear` | Clear aliases | Implemented (alias.ts subcommand) |
| [x] | `alias list` | List aliases | Implemented (alias.ts subcommand) |
| [x] | `alias remove` | Remove alias | Implemented (alias.ts subcommand) |
| [x] | `alias server add` | Add server alias | Implemented (alias.ts subcommand) |
| [x] | `alias server clear` | Clear server aliases | Implemented (alias.ts subcommand) |
| [x] | `alias server list` | List server aliases | Implemented (alias.ts subcommand) |
| [x] | `alias server remove` | Remove server alias | Implemented (alias.ts subcommand) |

---

## Premium Commands ⭐

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `perks` | View boost perks | Implemented (perks.ts) |
| [x] | `perks user` | View premium perks | Implemented (perks.ts subcommand) |
| [x] | `boost` | Boost a server | ⭐ Implemented (boost.ts) |
| [x] | `boosts` | View boosts | Implemented (boost.ts list + boosts.ts standalone) |
| [x] | `unboost` | Unboost a server | ⭐ Implemented (boost.ts deactivate + unboost.ts standalone) |

---

## Audio Filters (free for everyone)

*`/effects` is not gated: every listener can use every filter.*

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `8d` | 8D audio effect | Implemented ⭐ |
| [x] | `bassboost` | Bass boost effect | Implemented ⭐ |
| [x] | `clearfilters` | Clear all filters | Implemented |
| [x] | `distortion` | Distortion effect | Implemented ⭐ |
| [x] | `echo` | Echo effect | Implemented ⭐ |
| [x] | `filters` | View active filters | Implemented |
| [x] | `karaoke` | Karaoke effect | Implemented ⭐ |
| [x] | `pitch` | Change pitch | Implemented ⭐ |
| [x] | `pulsator` | Pulsator effect | Implemented ⭐ |
| [x] | `rate` | Change rate | Implemented ⭐ |
| [x] | `speed` | Change speed | Implemented ⭐ |
| [x] | `tremolo` | Tremolo effect | Implemented ⭐ |
| [x] | `vibrato` | Vibrato effect | Implemented ⭐ |

---

## Paging Commands (Utility)

*Note: These commands are used for text-based prefix command pagination. With slash commands, pagination is handled via interactive buttons on embeds rather than separate commands.*

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `previous page` | Previous page | Handled via embed buttons |
| [x] | `go to page` | Go to page | Handled via embed buttons |
| [x] | `next page` | Next page | Handled via embed buttons |
| [x] | `cancel` | Cancel paged message | Handled via embed buttons |
| [x] | `select` | Select entry | Handled via select menus |
| [x] | `renew` | Re-send paged message | Handled via embed buttons |

---

## Additional Implemented Commands

These are commands that exist in our bot but may not be in Jockie's API:

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `grab` | Save current track to DMs | Same as `save` |
| [x] | `nightcore` | Nightcore effect | Custom filter |
| [x] | `jump` | Jump to track | Alias for skipto |
| [x] | `play_file` | Play audio file | |
| [x] | `play_spotify` | Play Spotify tracks | |
| [x] | `playlist` | Playlist commands | |
| [x] | `patreon` | Patreon info | |
| [x] | `patreonadmin` | Patreon admin | |
| [x] | `setbitrate` | Set audio bitrate | |
| [x] | `resetbitrate` | Reset bitrate | |
| [x] | `uptime` | Bot uptime | |
| [x] | `stop` | Stop playback | |

---

## Feature Module Commands

Optional modules (`modules/`, see [modules/README.md](modules/README.md)). Each one loads on the primary bot only and can be turned off per server with `/settings modules` or from the dashboard; a turned-off module answers that it is off.

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `settings modules` | Turn feature modules (economy, moderation, tickets…) on or off | Manage Server + `settings` rule; stored in `GuildSettings.disabledModules` |

### Moderation (`modules/moderation`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `ban <user> [reason] [delete_messages] [duration]` | Ban a member for good or for a while, and delete their recent messages | Ban Members by default; respects the role hierarchy |
| [x] | `kick <user> [reason]` | Kick a member out of the server, with a reason in the mod log | Kick Members by default |
| [x] | `timeout <user> <duration> [reason]` | Time a member out for 10m, 2h, 1d… up to 28 days | Moderate Members by default |
| [x] | `warn <user> [reason]` | Warn a member; warnings add up to an automatic timeout or kick | Moderate Members by default |
| [x] | `mod unban <user> [reason]` | Lift a ban, picking from the server's bans | Moderate Members by default |
| [x] | `mod untimeout <user> [reason]` | End a member's timeout early | Moderate Members by default |
| [x] | `mod note <user> <text>` | Add a private note about a member that only moderators see | Moderate Members by default |
| [x] | `mod cases [user]` | Every case of a member, or the latest cases in the server | Moderate Members by default |
| [x] | `mod case <number> [reason] [void]` | Show one case, change its reason or void a warning | Moderate Members by default |
| [x] | `mod lockdown <on/off> [duration] [pause] [reason]` | Pause invites and DMs during a raid, for up to 24 hours | Moderate Members by default |
| [x] | `mod config [log_channel] [log_off] [dm_members] [escalation]` | Mod-log channel, DMs to members and warning escalation rules | Moderate Members by default |

### Economy (`modules/economy`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `daily` | Claim your daily coins; every day in a row pays more, and every seventh day brings a treasure chest | Global wallet; coins have no cash value and are never sold |
| [x] | `fish` | Fish for coins and collectibles in six rarities; better rods catch rarer fish | Global wallet; coins have no cash value and are never sold |
| [x] | `hunt` | Hunt for game, wood and leather; better bows find rarer animals | Global wallet; coins have no cash value and are never sold |
| [x] | `mine` | Mine ores, gems and stone; better pickaxes dig deeper | Global wallet; coins have no cash value and are never sold |
| [x] | `craft [item] [amount]` | Craft rods, bows, pickaxes and supplies from the materials you gather | Global wallet; coins have no cash value and are never sold |
| [x] | `blackjack <bet>` | Blackjack against the dealer with Hit, Stand and Double buttons | Global wallet; coins have no cash value and are never sold |
| [x] | `duel <user> <bet>` | Challenge a member to a dice duel; both stakes are held until it ends | Global wallet; coins have no cash value and are never sold |
| [x] | `rob <user>` | Try to steal from a member's wallet; get caught and you pay a fine. Vaults are safe | Global wallet; coins have no cash value and are never sold |
| [x] | `quests` | Daily and weekly quests, some for listening with Bypass, paid in coins, XP and chests | Global wallet; coins have no cash value and are never sold |
| [x] | `roles list` | The roles this server sells for coins | Global wallet; coins have no cash value and are never sold |
| [x] | `roles buy <role>` | Buy a role from this server's role shop | Global wallet; coins have no cash value and are never sold |
| [x] | `roles add <role> <price>` | Put a role up for sale in this server's role shop | Staff (Manage Roles or Manage Server); Bypass needs Manage Roles and a role above the one it sells |
| [x] | `roles remove <role>` | Take a role off this server's role shop | Staff (Manage Roles or Manage Server); Bypass needs Manage Roles and a role above the one it sells |
| [x] | `eco profile [user]` | Level, wallet, vault, daily streak and season of you or another member | Global wallet; coins have no cash value and are never sold |
| [x] | `eco inventory [user]` | Your items, tools and catches; sell fish and game in one tap | Global wallet; coins have no cash value and are never sold |
| [x] | `eco collection [user]` | Every fish, animal and ore found so far, by rarity | Global wallet; coins have no cash value and are never sold |
| [x] | `eco use <item>` | Use a luck charm, bait, energy drink, repair kit or chest, or equip a tool | Global wallet; coins have no cash value and are never sold |
| [x] | `eco sell <item> [amount]` | Sell items to the shop for coins | Global wallet; coins have no cash value and are never sold |
| [x] | `eco shop` | Starter tools, supplies and vault expansions | Global wallet; coins have no cash value and are never sold |
| [x] | `eco buy <item> [amount]` | Buy tools, supplies or a vault expansion from the shop | Global wallet; coins have no cash value and are never sold |
| [x] | `eco market [item]` | Browse the items other players sell, from every server | Global market, shared by every server |
| [x] | `eco list <item> <quantity> <price>` | Sell items to other players on the global market | Global market, shared by every server |
| [x] | `eco listings` | Your market listings and recent sales | Global market, shared by every server |
| [x] | `eco season` | This month's season: your tier, your points and the rewards at the end | Global wallet; coins have no cash value and are never sold |
| [x] | `eco deposit [amount]` | Move coins into your vault, where nobody can rob them | Global wallet; coins have no cash value and are never sold |
| [x] | `eco withdraw [amount]` | Take coins out of your vault | Global wallet; coins have no cash value and are never sold |

### Community: ranks and leaderboards (`modules/community`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `rank [member]` | Your listening level and place in this server as a card, or another member's | See Profile Commands above for how XP and the lineup are counted |
| [x] | `leaderboard [board] [page]` | Server leaderboards (listening XP, guess-the-song points and more) and the server's last 30 days: top songs, artists, listeners and busiest hours | See Profile Commands above for how XP and the lineup are counted |
| [x] | `match <member>` | How alike your music taste is to another member's, from listening in this server | See Profile Commands above for how XP and the lineup are counted |

### Tickets (`modules/tickets`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `ticket open [reason]` | Open a private ticket with the server's staff, optionally with a reason | The opener or staff |
| [x] | `ticket close [reason]` | Close the ticket you're in, with an optional reason (the opener or staff) | The opener or staff |
| [x] | `ticket reopen` | Reopen a closed ticket | The opener or staff |
| [x] | `ticket claim` | Take charge of a ticket so members know who is helping them | The opener or staff |
| [x] | `ticket add <member>` | Add a member to the ticket you're in | The opener or staff |
| [x] | `ticket remove <member>` | Remove a member from the ticket you're in | The opener or staff |
| [x] | `ticket rename <name>` | Rename the ticket you're in | The opener or staff |
| [x] | `ticket setup <staff_role> [log_channel] [mode] [category] [max_open]` | Set up tickets: staff role, log channel, private threads or channels, how many a member may have open | Staff (Manage Server) |
| [x] | `ticket panel <channel> [title] [message]` | Post the panel members open tickets from, with a button or a menu of reasons | Staff (Manage Server) |
| [x] | `ticket reason <action> <label> [description]` | Add or remove the reasons members pick when they open a ticket | Staff (Manage Server) |

### Giveaways (`modules/giveaways`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `giveaway start <prize> <duration> [winners] [channel] [required_role] [account_age] [booster_entries]` | Start a giveaway members enter with a button: winners, required role, minimum account age, extra entries for boosters | Manage Server by default |
| [x] | `giveaway end <giveaway>` | End a running giveaway now and draw its winners | Manage Server by default |
| [x] | `giveaway reroll <giveaway> [winners]` | Draw new winners for an ended giveaway, among those who haven't won | Manage Server by default |
| [x] | `giveaway delete <giveaway>` | Delete a giveaway and its card | Manage Server by default |
| [x] | `giveaway list` | The giveaways running in this server, with their entrants and end times | Manage Server by default |

### Starboard (`modules/starboard`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `starboard setup <channel> [emoji] [threshold] [self_star] [nsfw] [remove_below]` | Repost the server's best messages in a channel once they get enough stars: pick the emoji, how many it takes, self-stars and age-restricted handling | Manage Server by default; reposts by forwarding (no Message Content intent) |
| [x] | `starboard ignore <channel>` | Stop counting stars in a channel | Manage Server by default; reposts by forwarding (no Message Content intent) |
| [x] | `starboard unignore <channel>` | Count stars in an ignored channel again | Manage Server by default; reposts by forwarding (no Message Content intent) |
| [x] | `starboard settings` | Show the starboard's channel, emoji, threshold and ignored channels | Manage Server by default; reposts by forwarding (no Message Content intent) |
| [x] | `starboard disable` | Turn the starboard off, keeping its settings | Manage Server by default; reposts by forwarding (no Message Content intent) |

### Invites (`modules/invites`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `invites view [member]` | How many times a member's invite links were used, with their codes | Counts invite uses, not who joined (no Guild Members intent) |
| [x] | `invites top` | The members whose invite links were used most in the server | Counts invite uses, not who joined (no Guild Members intent) |
| [x] | `invites tracking <enabled>` | Turn invite tracking on or off; it counts invite uses, not who joined | Manage Server; Bypass needs Manage Server to read invite uses |
| [x] | `invites reset [member]` | Reset the invite counts of one member or everyone | Manage Server; Bypass needs Manage Server to read invite uses |

### Temporary voice rooms (`modules/rooms`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `room name <name>` | Rename your temporary voice room | Room owner |
| [x] | `room limit <limit>` | Set how many people fit in your room | Room owner |
| [x] | `room lock` | Lock your room: only you and the members you permit can join | Room owner |
| [x] | `room unlock` | Unlock your room so anyone can join | Room owner |
| [x] | `room hide` | Hide your room from everyone but you and the members you permit | Room owner |
| [x] | `room unhide` | Show your hidden room again | Room owner |
| [x] | `room permit <member>` | Let a member see and join your room, even when it's locked or hidden | Room owner |
| [x] | `room kick <member>` | Remove a member from your room and keep them out | Room owner |
| [x] | `room transfer <member>` | Give your room to someone in it | Room owner |
| [x] | `room claim` | Take over the room you're in when its owner has left | Room owner |
| [x] | `room setup <hub> [category] [name] [limit]` | Join to create: members who join the hub channel get their own voice room, deleted when it empties | Manage Channels; Bypass needs Manage Channels and Move Members |
| [x] | `room disable` | Turn Join to create off; open rooms stay until they empty | Manage Channels; Bypass needs Manage Channels and Move Members |

### Games (`modules/games`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `game [which]` | Music games for the whole channel in a Discord Activity: music quiz, higher or lower, finish the lyric | Needs Use Activities in the channel and the Activity switched on for the application |

### AI characters (`modules/characters`)

| Status | Command | Description | Notes |
|--------|---------|-------------|-------|
| [x] | `talk <character> <message>` | Talk to an AI character in the channel; it answers in its own voice and remembers your last messages | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character list` | The AI characters you can talk to: seven built in, plus your server's own | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character info <character>` | Who an AI character is, with a button to talk to it | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character create` | Make an AI character for your server: name, emoji, colour and personality | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character edit <character>` | Change one of your server's AI characters | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character delete <character>` | Delete one of your server's AI characters and what it remembers | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `character forget [character]` | Erase what one AI character, or all of them, remember of you | Claude credit keys; daily limits per server and member, higher with premium |
| [x] | `imagine song <prompt> [genre]` | A song idea written by AI: title, lyrics and chords (text, no audio) | Text only, no audio. `/imagine image` registers only when `OPENAI_API_KEY` or `VENICE_API_KEY` is set |

---

## Summary

### Implemented Commands: 164 command files
### Total Expected Commands: ~200+
### Coverage: ~98%+ (All major features implemented)

### Commands Added Latest Session:
- `wind` - Wind to desired position in track
- `recentlyplayed` - View recently played tracks
- `repeat` - Unified repeat command with current/queue/disable/status subcommands
- `claim` - Standalone claim session ownership command
- `transfer` - Standalone transfer session ownership command
- `unboost` - Standalone unboost command
- `boosts` - Standalone view boosts command

### Commands Added Previous Session:
- `playselect` - Select tracks from playlist via menu
- `playsingle` - Queue single track from playlist by position
- `autodelete` - Toggle auto-delete bot messages
- `selectrandom` - Configure random track selection mode
- `removeafterplayed` - Auto-remove played tracks
- `shufflerepeat` - Shuffle on repeat mode
- `limits` - Track, playlist, and user limits (comprehensive)
- `announceconfig` - Text/stage/voice announcement settings
- `searchtype` - Default search platform setting
- `userprefs` - Personal user preferences
- `sessionmode` - Session and permission modes
- `selfprefix` - Personal prefix management
- `textchannelconfig` - Text channel settings (delete original, notify type, thread policy)
- `sharecodes` - List collection share codes
- `addunique` - Add only unique tracks
- `voiceannounce` - Voice TTS announcements
- `serverconfig` - Server-wide settings (multi-bot, dashboard access, page settings)
- `voicechannelconfig` - Voice channel disabled message
- Updated `defaults.ts` with selectrandom and removeafterplayed

### All Major Feature Areas Complete:
1. ✅ **Playback Commands** - All play, queue, and control commands
2. ✅ **Track State Commands** - Forward, backward, seek, wind, volume, etc.
3. ✅ **Queue Management** - Shuffle, sort, move, remove, etc.
4. ✅ **Information Commands** - Queue, nowplaying, history, recentlyplayed, etc.
5. ✅ **Profile Commands** - User profiles and customization
6. ✅ **Collection Commands** - Full collection/playlist management
7. ✅ **Game Commands** - Guess the song, leaderboards
8. ✅ **Settings Commands** - All server, channel, and user settings
9. ✅ **Permission Commands** - Full permission system
10. ✅ **Prefix/Mapping Commands** - Server and personal prefixes, mappings
11. ✅ **Premium Commands** - Boost, unboost, boosts, perks
12. ✅ **Channel Restrictions** - Text and voice channel management
13. ✅ **Announcement Settings** - Text, voice, stage announcements
14. ✅ **Repeat Commands** - Unified repeat with multiple modes
15. ✅ **Ownership Commands** - Claim, transfer, ownership management
16. ✅ **Feature Modules** - Moderation, economy, community, tickets, giveaways, starboard, invites, rooms, games and AI characters, each one off with `/settings modules`
