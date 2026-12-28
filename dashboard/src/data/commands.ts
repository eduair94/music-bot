/**
 * Public slash-command catalogue shown on the landing site.
 * Every entry is a path the bot registers: structs/Bot.ts loads the top-level
 * files in commands/ (commands_disabled/ is not loaded). A command that is only
 * a group of subcommands is listed once per subcommand. The commands left
 * out on purpose are in commands.test.ts (LEFT_OUT), each with its reason;
 * that test fails when a command or subcommand has no entry here.
 *
 * The site shows this copy translated, from messages/en/commandsData.json. Client
 * components read it, so it sits under commandsData.client:
 *  - a command's description: commandsData.client.commands.<id>
 *  - a category's label and description: commandsData.client.categories.<category>.name / .description
 *  - descriptive words in usage placeholders: commandsData.client.args.<key> (localizeUsage)
 * The English `description` and `categoryDescriptions` below are the same text,
 * kept for the site assistant, search and tests (commands.test.ts checks that
 * they match the catalog). Command names, option names and usage syntax are
 * never translated.
 *
 * Only types come from the catalog here: this module is bundled into client
 * components, and the catalog file also holds the command manuals.
 */

import type commandsCopy from "../../messages/en/commandsData.json";

/** Key of a command's copy under commandsData.client.commands. */
export type CommandId = keyof (typeof commandsCopy)["client"]["commands"];

export type CommandCategory =
  | "Music"
  | "Playlists"
  | "Queue"
  | "Controls"
  | "Filters"
  | "Info"
  | "AI"
  | "Utility"
  | "Settings"
  | "Community"
  | "Economy"
  | "Moderation"
  | "Premium";

export interface Command {
  /** Catalog key of its copy (commandsData.client.commands.<id>). */
  id: CommandId;
  /** Slash command as typed in Discord; never translated. */
  name: string;
  /** English description; on the site, render the catalog text for `id`. */
  description: string;
  /** Syntax; render it through localizeUsage. */
  usage: string;
  category: CommandCategory;
  isNew?: boolean;
  isPremium?: boolean;
  adminOnly?: boolean;
}

export const commands: Command[] = [
  // Music
  { id: "play", name: "/play", description: "Play from YouTube, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp, Twitch and more; results appear as you type", usage: "/play <song or URL> [next] [source]", category: "Music" },
  { id: "playSpotify", name: "/play_spotify", description: "Search and play music from Spotify", usage: "/play_spotify <song or URL>", category: "Music" },
  { id: "playFile", name: "/play_file", description: "Play an uploaded audio file", usage: "/play_file <file> [title]", category: "Music" },
  { id: "search", name: "/search", description: "Search and pick from multiple results", usage: "/search <query>", category: "Music" },
  { id: "playnext", name: "/playnext", description: "Play a track next, or start playback if nothing is on", usage: "/playnext <song or URL>", category: "Music" },
  { id: "playnow", name: "/playnow", description: "Play a track right away, skipping the current one", usage: "/playnow <song or URL>", category: "Music" },
  { id: "radio", name: "/radio", description: "Start an endless station from one song", usage: "/radio <song>", category: "Music", isNew: true },
  { id: "station", name: "/station", description: "Play an internet radio station live, found by name, country, state or genre, or at random", usage: "/station [name] [country] [genre] [state]", category: "Music", isNew: true },
  { id: "podcast", name: "/podcast", description: "Play a podcast's latest episode or pick one, and queue the episodes after it", usage: "/podcast <show> [episode] [more]", category: "Music", isNew: true },
  { id: "charts", name: "/charts", description: "Play today’s Spotify Top 50 (up to 100) or Viral 50 of any of 72 countries, or Global", usage: "/charts [country] [chart] [songs]", category: "Music", isNew: true },
  { id: "aiPlaylist", name: "/ai playlist", description: "AI DJ: describe a mood or occasion and get a playlist that starts playing", usage: "/ai playlist <prompt> [count] [play] [next]", category: "Music", isNew: true },
  { id: "aiRadio", name: "/ai radio", description: "AI DJ: endless radio that keeps to your description", usage: "/ai radio <prompt>", category: "Music", isNew: true },
  { id: "guessStart", name: "/guess start", description: "Guess-the-song game in your voice channel, from 30-second previews", usage: "/guess start [rounds] [genre]", category: "Music", isNew: true },
  { id: "guessStop", name: "/guess stop", description: "Stop the guess-the-song game", usage: "/guess stop", category: "Music" },
  { id: "guessLeaderboard", name: "/guess leaderboard", description: "This server's guess-the-song ranking, this month or all time", usage: "/guess leaderboard [period]", category: "Music", isNew: true },
  { id: "game", name: "/game", description: "Music games for the whole channel in a Discord Activity: music quiz, higher or lower, finish the lyric", usage: "/game [which]", category: "Music", isNew: true },

  // Playlists: your collections, the server's playlists, release alerts
  { id: "collectionsList", name: "/collections list", description: "View all your collections", usage: "/collections list", category: "Playlists" },
  { id: "collectionsCreate", name: "/collections create", description: "Create a new collection", usage: "/collections create <name> [description]", category: "Playlists" },
  { id: "collectionsSave", name: "/collections save", description: "Save current queue as a collection", usage: "/collections save <name>", category: "Playlists" },
  { id: "collectionsAddcurrent", name: "/collections addcurrent", description: "Add the current playing track to a collection", usage: "/collections addcurrent <name>", category: "Playlists" },
  { id: "collectionsImport", name: "/collections import", description: "Import a playlist from Spotify, YouTube, Deezer or Apple Music", usage: "/collections import <url> [name]", category: "Playlists" },
  { id: "collectionsLoad", name: "/collections load", description: "Load a collection into the queue", usage: "/collections load <name>", category: "Playlists" },
  { id: "collectionsView", name: "/collections view", description: "View a collection's tracks", usage: "/collections view <name>", category: "Playlists" },
  { id: "collectionsRemovetrack", name: "/collections removetrack", description: "Remove a track from a collection", usage: "/collections removetrack <name> <position>", category: "Playlists" },
  { id: "collectionsRename", name: "/collections rename", description: "Rename a collection", usage: "/collections rename <old_name> <new_name>", category: "Playlists" },
  { id: "collectionsMerge", name: "/collections merge", description: "Merge one collection into another", usage: "/collections merge <source> <target>", category: "Playlists" },
  { id: "collectionsShare", name: "/collections share", description: "Create a share code for a collection", usage: "/collections share <name>", category: "Playlists" },
  { id: "collectionsUnshare", name: "/collections unshare", description: "Remove share code from a collection", usage: "/collections unshare <name>", category: "Playlists" },
  { id: "collectionsClone", name: "/collections clone", description: "Clone a collection from a share code", usage: "/collections clone <share_code> <name>", category: "Playlists" },
  { id: "collectionsDelete", name: "/collections delete", description: "Delete a collection", usage: "/collections delete <name>", category: "Playlists" },
  { id: "playlistsList", name: "/playlists list", description: "List the server playlists", usage: "/playlists list", category: "Playlists" },
  { id: "playlistsView", name: "/playlists view", description: "Show the songs of a server playlist", usage: "/playlists view <name>", category: "Playlists" },
  { id: "playlistsPlay", name: "/playlists play", description: "Queue a server playlist", usage: "/playlists play <name> [next]", category: "Playlists" },
  { id: "playlistsCopy", name: "/playlists copy", description: "Copy a server playlist into your own collections", usage: "/playlists copy <name> [as]", category: "Playlists" },
  { id: "playlistsCreate", name: "/playlists create", description: "Create an empty server playlist (DJs)", usage: "/playlists create <name> [description]", category: "Playlists" },
  { id: "playlistsSave", name: "/playlists save", description: "Save the current queue as a server playlist (DJs)", usage: "/playlists save <name>", category: "Playlists" },
  { id: "playlistsAdd", name: "/playlists add", description: "Add the current song, or a song you name, to a server playlist (DJs)", usage: "/playlists add <name> [song]", category: "Playlists" },
  { id: "playlistsImport", name: "/playlists import", description: "Import a Spotify, YouTube, Deezer or Apple Music playlist as a server playlist (DJs)", usage: "/playlists import <url> [name]", category: "Playlists" },
  { id: "playlistsRemove", name: "/playlists remove", description: "Remove a song from a server playlist (DJs)", usage: "/playlists remove <name> <position>", category: "Playlists" },
  { id: "playlistsRename", name: "/playlists rename", description: "Rename a server playlist (DJs)", usage: "/playlists rename <name> <new_name>", category: "Playlists" },
  { id: "playlistsDelete", name: "/playlists delete", description: "Delete a server playlist (DJs)", usage: "/playlists delete <name>", category: "Playlists" },
  { id: "releasesFollow", name: "/releases follow", description: "Follow an artist to hear about their new releases", usage: "/releases follow <artist>", category: "Playlists" },
  { id: "releasesUnfollow", name: "/releases unfollow", description: "Stop following an artist", usage: "/releases unfollow <artist>", category: "Playlists" },
  { id: "releasesList", name: "/releases list", description: "See the artists you follow and change their alerts", usage: "/releases list", category: "Playlists" },
  { id: "releasesLatest", name: "/releases latest", description: "New music from the artists you follow", usage: "/releases latest", category: "Playlists" },
  { id: "releasesAlerts", name: "/releases alerts", description: "Turn release DMs on or off", usage: "/releases alerts <dm>", category: "Playlists" },
  { id: "releasefeedChannel", name: "/releasefeed channel", description: "Choose the channel where new releases are posted", usage: "/releasefeed channel <channel> [role]", category: "Playlists", adminOnly: true },
  { id: "releasefeedFollow", name: "/releasefeed follow", description: "Add an artist to this server's release feed", usage: "/releasefeed follow <artist>", category: "Playlists", adminOnly: true },
  { id: "releasefeedUnfollow", name: "/releasefeed unfollow", description: "Remove an artist from this server's release feed", usage: "/releasefeed unfollow <artist>", category: "Playlists", adminOnly: true },
  { id: "releasefeedList", name: "/releasefeed list", description: "See this server's release feed", usage: "/releasefeed list", category: "Playlists", adminOnly: true },
  { id: "releasefeedTest", name: "/releasefeed test", description: "Post a test card in the feed channel", usage: "/releasefeed test", category: "Playlists", adminOnly: true },
  { id: "releasefeedOff", name: "/releasefeed off", description: "Pause this server's release feed", usage: "/releasefeed off", category: "Playlists", adminOnly: true },

  // Queue
  { id: "queue", name: "/queue", description: "View the current queue with pagination", usage: "/queue", category: "Queue" },
  { id: "infoQueue", name: "/info queue", description: "Queue length, total duration, and contributors", usage: "/info queue", category: "Queue" },
  { id: "infoNextup", name: "/info nextup", description: "Preview the next five tracks in the queue", usage: "/info nextup", category: "Queue" },
  { id: "skip", name: "/skip", description: "Skip the current song; without permission it counts as a vote. DJs can force it past a vote or a loop", usage: "/skip [force]", category: "Queue" },
  { id: "jump", name: "/jump", description: "Jump to a position in the queue", usage: "/jump <position>", category: "Queue" },
  { id: "voteskip", name: "/voteskip", description: "Start a vote to skip the current track", usage: "/voteskip", category: "Queue" },
  { id: "partyVote", name: "/party vote", description: "Let your voice channel vote the next song, or add a song to the vote", usage: "/party vote [song]", category: "Queue", isNew: true },
  { id: "partyMode", name: "/party mode", description: "Party mode: every song opens a vote on the next one while 2 or more people listen", usage: "/party mode [enabled] [liveseconds]", category: "Queue", isNew: true },
  { id: "previous", name: "/previous", description: "Play the previous track from history", usage: "/previous", category: "Queue" },
  { id: "remove", name: "/remove", description: "Remove one or more songs from the queue by position", usage: "/remove <positions>", category: "Queue" },
  { id: "queuemanageRemoverange", name: "/queuemanage removerange", description: "Remove a range of tracks from the queue", usage: "/queuemanage removerange <start> <end>", category: "Queue" },
  { id: "queuemanageRemovelast", name: "/queuemanage removelast", description: "Remove the last N tracks from the queue", usage: "/queuemanage removelast <count>", category: "Queue" },
  { id: "queuemanageRemovedupes", name: "/queuemanage removedupes", description: "Remove every duplicate track from the queue", usage: "/queuemanage removedupes", category: "Queue" },
  { id: "queuemanageRemoveuser", name: "/queuemanage removeuser", description: "Remove every track a user queued", usage: "/queuemanage removeuser <user>", category: "Queue" },
  { id: "queuemanageRemoveabsent", name: "/queuemanage removeabsent", description: "Remove tracks from users who are not in voice", usage: "/queuemanage removeabsent", category: "Queue" },
  { id: "move", name: "/move", description: "Move a track to a new position", usage: "/move <from> <to>", category: "Queue" },
  { id: "queuemanageSwap", name: "/queuemanage swap", description: "Swap the positions of two tracks", usage: "/queuemanage swap <pos1> <pos2>", category: "Queue" },
  { id: "shuffle", name: "/shuffle", description: "Shuffle the queue", usage: "/shuffle", category: "Queue" },
  { id: "queuemanageReverse", name: "/queuemanage reverse", description: "Reverse the queue order", usage: "/queuemanage reverse", category: "Queue" },
  { id: "queuemanageSort", name: "/queuemanage sort", description: "Sort the queue by title or duration", usage: "/queuemanage sort <order>", category: "Queue" },
  { id: "clear", name: "/clear", description: "Clear every track from the queue", usage: "/clear", category: "Queue" },

  // Controls
  { id: "pause", name: "/pause", description: "Pause the current track", usage: "/pause", category: "Controls" },
  { id: "resume", name: "/resume", description: "Resume paused playback", usage: "/resume", category: "Controls" },
  { id: "stop", name: "/stop", description: "Stop playback and clear the queue", usage: "/stop", category: "Controls" },
  { id: "volume", name: "/volume", description: "Show or set the playback volume", usage: "/volume [0-100]", category: "Controls" },
  { id: "seek", name: "/seek", description: "Seek to a specific time in the track", usage: "/seek <time>", category: "Controls" },
  { id: "rewind", name: "/rewind", description: "Rewind the track by a number of seconds (10 by default)", usage: "/rewind [seconds]", category: "Controls" },
  { id: "replay", name: "/replay", description: "Replay the current track from the start", usage: "/replay", category: "Controls" },
  { id: "loop", name: "/loop", description: "Repeat off, this song, or the whole queue", usage: "/loop [off|track|queue]", category: "Controls" },
  { id: "autoplay", name: "/autoplay", description: "Keep playing related songs when the queue ends", usage: "/autoplay [enabled] [default]", category: "Controls", isNew: true },
  { id: "mode247", name: "/247", description: "Stay in the voice channel around the clock, also after restarts", usage: "/247 [enabled]", category: "Controls", isNew: true, isPremium: true, adminOnly: true },
  { id: "join", name: "/join", description: "Bring the bot into your voice channel", usage: "/join", category: "Controls" },
  { id: "leave", name: "/leave", description: "Disconnect the bot from the voice channel", usage: "/leave", category: "Controls" },

  // Filters
  { id: "effectsBassboost", name: "/effects bassboost", description: "Bass boost on the live stream; level Off removes it", usage: "/effects bassboost [level]", category: "Filters" },
  { id: "effectsNightcore", name: "/effects nightcore", description: "Nightcore effect (faster and higher pitch)", usage: "/effects nightcore [on/off]", category: "Filters" },
  { id: "effectsVaporwave", name: "/effects vaporwave", description: "Vaporwave effect (slower and lower pitch)", usage: "/effects vaporwave [on/off]", category: "Filters" },
  { id: "effects8d", name: "/effects 8d", description: "8D audio that rotates the sound around you", usage: "/effects 8d [on/off]", category: "Filters" },
  { id: "effectsTremolo", name: "/effects tremolo", description: "Tremolo effect (wavering volume)", usage: "/effects tremolo [on/off]", category: "Filters" },
  { id: "effectsVibrato", name: "/effects vibrato", description: "Vibrato effect (wavering pitch)", usage: "/effects vibrato [on/off]", category: "Filters" },
  { id: "effectsKaraoke", name: "/effects karaoke", description: "Karaoke effect that reduces vocals", usage: "/effects karaoke [on/off]", category: "Filters" },
  { id: "effectsDistortion", name: "/effects distortion", description: "Heavy, loud distortion effect", usage: "/effects distortion [on/off]", category: "Filters" },
  { id: "effectsLofi", name: "/effects lofi", description: "Lo-fi effect (slightly slower, lower, and wider)", usage: "/effects lofi [on/off]", category: "Filters" },
  { id: "effectsHaas", name: "/effects haas", description: "Haas effect for a wider stereo image", usage: "/effects haas [on/off]", category: "Filters" },
  { id: "effectsSurrounding", name: "/effects surrounding", description: "Surround sound effect", usage: "/effects surrounding [on/off]", category: "Filters" },
  { id: "effectsPulsator", name: "/effects pulsator", description: "Pulsator effect that pulses the sound between ears", usage: "/effects pulsator [on/off]", category: "Filters" },
  { id: "effectsReverse", name: "/effects reverse", description: "Play the track’s audio backwards", usage: "/effects reverse [on/off]", category: "Filters" },
  { id: "effectsList", name: "/effects list", description: "List the active effects", usage: "/effects list", category: "Filters" },
  { id: "effectsClear", name: "/effects clear", description: "Remove every active effect", usage: "/effects clear", category: "Filters" },

  // Info
  { id: "nowplaying", name: "/nowplaying", description: "Bring the live player with its buttons to the bottom of the chat", usage: "/nowplaying", category: "Info" },
  { id: "infoSong", name: "/info song", description: "Details for the playing track: artist, length, requester, and source", usage: "/info song", category: "Info" },
  { id: "lyrics", name: "/lyrics", description: "Lyrics for what’s playing or any song, also in DMs", usage: "/lyrics [song]", category: "Info" },
  { id: "songinfo", name: "/songinfo", description: "Spotify plays, monthly listeners, BPM, key, writers, producers and next concert for any song", usage: "/songinfo [song]", category: "Info", isNew: true },
  { id: "statsHistory", name: "/stats history", description: "Recently played tracks", usage: "/stats history", category: "Info" },
  { id: "history", name: "/history", description: "Songs played in this server lately, optionally only one member’s requests", usage: "/history [user]", category: "Info", isNew: true },
  { id: "userProfile", name: "/user profile", description: "Your listening card: level, top artists, hours, songs and day streak", usage: "/user profile [target]", category: "Info", isNew: true },
  { id: "userLeaderboard", name: "/user leaderboard", description: "This server’s top listeners by level", usage: "/user leaderboard", category: "Info", isNew: true },
  { id: "grab", name: "/grab", description: "Send the current track info to your DMs", usage: "/grab", category: "Info" },
  { id: "vote", name: "/vote", description: "Vote for the bot and unlock 24/7 and studio quality for 12 hours", usage: "/vote", category: "Premium", isNew: true },
  { id: "statsBot", name: "/stats bot", description: "Bot statistics and performance", usage: "/stats bot", category: "Info" },
  { id: "statsSession", name: "/stats session", description: "This session’s queue size, total length, and loop mode", usage: "/stats session", category: "Info" },
  { id: "statsLeaderboard", name: "/stats leaderboard", description: "Who queued the most tracks in the current queue", usage: "/stats leaderboard", category: "Info" },
  { id: "infoAbout", name: "/info about", description: "About Bypass: servers, uptime, and versions", usage: "/info about", category: "Info" },
  { id: "infoChangelogs", name: "/info changelogs", description: "Recent updates and changes", usage: "/info changelogs", category: "Info" },
  { id: "listenbrainzLink", name: "/lastfm listenbrainz link", description: "Send the songs you hear with Bypass to your ListenBrainz, with your user token", usage: "/lastfm listenbrainz link <token>", category: "Info", isNew: true },
  { id: "listenbrainzUnlink", name: "/lastfm listenbrainz unlink", description: "Stop sending your listens to ListenBrainz and forget your token", usage: "/lastfm listenbrainz unlink", category: "Info", isNew: true },
  { id: "listenbrainzStatus", name: "/lastfm listenbrainz status", description: "See which ListenBrainz account your listens go to", usage: "/lastfm listenbrainz status", category: "Info", isNew: true },

  // Community: ranks, leaderboards, server stats and taste match (modules/community)
  { id: "rank", name: "/rank", description: "Your listening level and place in this server as a card, or another member’s", usage: "/rank [member]", category: "Community", isNew: true },
  { id: "pass", name: "/pass", description: "Your music tasks for today and this week, badges, card skins, the week’s ranking and your invite link", usage: "/pass", category: "Community", isNew: true },
  { id: "leaderboard", name: "/leaderboard", description: "Server leaderboards (listening XP, guess-the-song points and more) and the server’s last 30 days: top songs, artists, listeners and busiest hours", usage: "/leaderboard [board] [page]", category: "Community", isNew: true },
  { id: "match", name: "/match", description: "How alike your music taste is to another member’s, from listening in this server", usage: "/match <member>", category: "Community", isNew: true },
  // Community: tickets, giveaways, starboard, invite counts, temporary voice rooms
  { id: "ticketOpen", name: "/ticket open", description: "Open a private ticket with the server's staff, optionally with a reason", usage: "/ticket open [reason]", category: "Community", isNew: true },
  { id: "ticketClose", name: "/ticket close", description: "Close the ticket you're in, with an optional reason (the opener or staff)", usage: "/ticket close [reason]", category: "Community", isNew: true },
  { id: "ticketReopen", name: "/ticket reopen", description: "Reopen a closed ticket", usage: "/ticket reopen", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketClaim", name: "/ticket claim", description: "Take charge of a ticket so members know who is helping them", usage: "/ticket claim", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketAdd", name: "/ticket add", description: "Add a member to the ticket you're in", usage: "/ticket add <member>", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketRemove", name: "/ticket remove", description: "Remove a member from the ticket you're in", usage: "/ticket remove <member>", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketRename", name: "/ticket rename", description: "Rename the ticket you're in", usage: "/ticket rename <name>", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketSetup", name: "/ticket setup", description: "Set up tickets: staff role, log channel, private threads or channels, how many a member may have open", usage: "/ticket setup <staff_role> [log_channel] [mode] [category] [max_open]", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketPanel", name: "/ticket panel", description: "Post the panel members open tickets from, with a button or a menu of reasons", usage: "/ticket panel <channel> [title] [message]", category: "Community", isNew: true, adminOnly: true },
  { id: "ticketReason", name: "/ticket reason", description: "Add or remove the reasons members pick when they open a ticket", usage: "/ticket reason <action> <label> [description]", category: "Community", isNew: true, adminOnly: true },
  { id: "giveawayStart", name: "/giveaway start", description: "Start a giveaway members enter with a button: winners, required role, minimum account age, extra entries for boosters", usage: "/giveaway start <prize> <duration> [winners] [channel] [required_role] [account_age] [booster_entries]", category: "Community", isNew: true, adminOnly: true },
  { id: "giveawayEnd", name: "/giveaway end", description: "End a running giveaway now and draw its winners", usage: "/giveaway end <giveaway>", category: "Community", isNew: true, adminOnly: true },
  { id: "giveawayReroll", name: "/giveaway reroll", description: "Draw new winners for an ended giveaway, among those who haven't won", usage: "/giveaway reroll <giveaway> [winners]", category: "Community", isNew: true, adminOnly: true },
  { id: "giveawayDelete", name: "/giveaway delete", description: "Delete a giveaway and its card", usage: "/giveaway delete <giveaway>", category: "Community", isNew: true, adminOnly: true },
  { id: "giveawayList", name: "/giveaway list", description: "The giveaways running in this server, with their entrants and end times", usage: "/giveaway list", category: "Community", isNew: true, adminOnly: true },
  { id: "starboardSetup", name: "/starboard setup", description: "Repost the server's best messages in a channel once they get enough stars: pick the emoji, how many it takes, self-stars and age-restricted handling", usage: "/starboard setup <channel> [emoji] [threshold] [self_star] [nsfw] [remove_below]", category: "Community", isNew: true, adminOnly: true },
  { id: "starboardIgnore", name: "/starboard ignore", description: "Stop counting stars in a channel", usage: "/starboard ignore <channel>", category: "Community", isNew: true, adminOnly: true },
  { id: "starboardUnignore", name: "/starboard unignore", description: "Count stars in an ignored channel again", usage: "/starboard unignore <channel>", category: "Community", isNew: true, adminOnly: true },
  { id: "starboardSettings", name: "/starboard settings", description: "Show the starboard's channel, emoji, threshold and ignored channels", usage: "/starboard settings", category: "Community", isNew: true, adminOnly: true },
  { id: "starboardDisable", name: "/starboard disable", description: "Turn the starboard off, keeping its settings", usage: "/starboard disable", category: "Community", isNew: true, adminOnly: true },
  { id: "invitesView", name: "/invites view", description: "How many times a member's invite links were used, with their codes", usage: "/invites view [member]", category: "Community", isNew: true },
  { id: "invitesTop", name: "/invites top", description: "The members whose invite links were used most in the server", usage: "/invites top", category: "Community", isNew: true },
  { id: "invitesTracking", name: "/invites tracking", description: "Turn invite tracking on or off; it counts invite uses, not who joined", usage: "/invites tracking <enabled>", category: "Community", isNew: true, adminOnly: true },
  { id: "invitesReset", name: "/invites reset", description: "Reset the invite counts of one member or everyone", usage: "/invites reset [member]", category: "Community", isNew: true, adminOnly: true },
  { id: "roomName", name: "/room name", description: "Rename your temporary voice room", usage: "/room name <name>", category: "Community", isNew: true },
  { id: "roomLimit", name: "/room limit", description: "Set how many people fit in your room", usage: "/room limit <limit>", category: "Community", isNew: true },
  { id: "roomLock", name: "/room lock", description: "Lock your room: only you and the members you permit can join", usage: "/room lock", category: "Community", isNew: true },
  { id: "roomUnlock", name: "/room unlock", description: "Unlock your room so anyone can join", usage: "/room unlock", category: "Community", isNew: true },
  { id: "roomHide", name: "/room hide", description: "Hide your room from everyone but you and the members you permit", usage: "/room hide", category: "Community", isNew: true },
  { id: "roomUnhide", name: "/room unhide", description: "Show your hidden room again", usage: "/room unhide", category: "Community", isNew: true },
  { id: "roomPermit", name: "/room permit", description: "Let a member see and join your room, even when it's locked or hidden", usage: "/room permit <member>", category: "Community", isNew: true },
  { id: "roomKick", name: "/room kick", description: "Remove a member from your room and keep them out", usage: "/room kick <member>", category: "Community", isNew: true },
  { id: "roomTransfer", name: "/room transfer", description: "Give your room to someone in it", usage: "/room transfer <member>", category: "Community", isNew: true },
  { id: "roomClaim", name: "/room claim", description: "Take over the room you're in when its owner has left", usage: "/room claim", category: "Community", isNew: true },
  { id: "roomSetup", name: "/room setup", description: "Join to create: members who join the hub channel get their own voice room, deleted when it empties", usage: "/room setup <hub> [category] [name] [limit]", category: "Community", isNew: true, adminOnly: true },
  { id: "roomDisable", name: "/room disable", description: "Turn Join to create off; open rooms stay until they empty", usage: "/room disable", category: "Community", isNew: true, adminOnly: true },
  // AI: characters (modules/characters). /imagine image is left out until an image key is live (commands.test.ts).
  { id: "talk", name: "/talk", description: "Talk to an AI character in the channel; it answers in its own voice and remembers your last messages", usage: "/talk <character> <message>", category: "AI", isNew: true },
  { id: "characterList", name: "/character list", description: "The AI characters you can talk to: seven built in, plus your server's own", usage: "/character list", category: "AI", isNew: true },
  { id: "characterInfo", name: "/character info", description: "Who an AI character is, with a button to talk to it", usage: "/character info <character>", category: "AI" },
  { id: "characterCreate", name: "/character create", description: "Make an AI character for your server: name, emoji, colour and personality", usage: "/character create", category: "AI", isNew: true, adminOnly: true },
  { id: "characterEdit", name: "/character edit", description: "Change one of your server's AI characters", usage: "/character edit <character>", category: "AI", adminOnly: true },
  { id: "characterDelete", name: "/character delete", description: "Delete one of your server's AI characters and what it remembers", usage: "/character delete <character>", category: "AI", adminOnly: true },
  { id: "characterForget", name: "/character forget", description: "Erase what one AI character, or all of them, remember of you", usage: "/character forget [character]", category: "AI" },
  { id: "imagineSong", name: "/imagine song", description: "A song idea written by AI: title, lyrics and chords (text, no audio)", usage: "/imagine song <prompt> [genre]", category: "AI", isNew: true },

  // Utility
  { id: "help", name: "/help", description: "List every command with a description", usage: "/help", category: "Utility" },
  { id: "ping", name: "/ping", description: "Check bot latency", usage: "/ping", category: "Utility" },
  { id: "statsUptime", name: "/stats uptime", description: "How long the bot has been online", usage: "/stats uptime", category: "Utility" },
  { id: "invite", name: "/invite", description: "Get the link to add Bypass to another server", usage: "/invite", category: "Utility" },
  { id: "dashboard", name: "/dashboard", description: "Get the link to the web dashboard", usage: "/dashboard", category: "Utility" },
  { id: "feedback", name: "/feedback", description: "Send the team an idea, a bug report or kind words", usage: "/feedback", category: "Utility", isNew: true },
  { id: "infoSupport", name: "/info support", description: "Get an invite to the support server", usage: "/info support", category: "Utility" },
  { id: "infoFaq", name: "/info faq", description: "Answers to common questions", usage: "/info faq", category: "Utility" },

  // Settings (admin)
  { id: "setup", name: "/setup", description: "Quick setup in about a minute: who controls the music, the DJ role, the language and where commands work. Undo for 7 days", usage: "/setup", category: "Settings", isNew: true, adminOnly: true },
  { id: "language", name: "/language", description: "Pick the server language, or let each member use their own", usage: "/language <language|auto>", category: "Settings", isNew: true, adminOnly: true },
  { id: "djStatus", name: "/dj status", description: "See whether DJ-only mode is on, who the DJs are and whether you are one", usage: "/dj status", category: "Settings", isNew: true },
  { id: "djMode", name: "/dj mode", description: "DJ-only mode: only DJs skip, stop, edit the queue, or change volume and effects. Server admins always count as DJs", usage: "/dj mode <enabled>", category: "Settings", isNew: true, adminOnly: true },
  { id: "djGive", name: "/dj give", description: "Make a member a DJ", usage: "/dj give <member>", category: "Settings", isNew: true, adminOnly: true },
  { id: "djTake", name: "/dj take", description: "Stop a member being a DJ", usage: "/dj take <member>", category: "Settings", isNew: true, adminOnly: true },
  { id: "djRole", name: "/dj role", description: "Add or remove DJ roles, or list them", usage: "/dj role [add] [remove]", category: "Settings", isNew: true, adminOnly: true },
  { id: "djOptions", name: "/dj options", description: "Choose who else can skip under DJ-only mode: the song's requester, a member alone with Bypass, or a vote (and its share)", usage: "/dj options [requester] [alone] [vote] [votepercent]", category: "Settings", isNew: true, adminOnly: true },
  { id: "settingsView", name: "/settings view", description: "Show the current server settings", usage: "/settings view", category: "Settings", adminOnly: true },
  { id: "settingsDjrole", name: "/settings djrole", description: "Pick the DJ role allowed to control music", usage: "/settings djrole", category: "Settings", adminOnly: true },
  { id: "settingsAdminrole", name: "/settings adminrole", description: "Pick the role allowed to change settings", usage: "/settings adminrole", category: "Settings", adminOnly: true },
  { id: "settingsVolume", name: "/settings volume", description: "Set the default and maximum volume", usage: "/settings volume [default] [max]", category: "Settings", adminOnly: true },
  { id: "settingsQueue", name: "/settings queue", description: "Set the queue size limit and block duplicates", usage: "/settings queue [maxsize] [preventduplicates]", category: "Settings", adminOnly: true },
  { id: "settingsBehavior", name: "/settings behavior", description: "Announcements, auto-leave, and leave timeout", usage: "/settings behavior [announcements] [autoleave] [leavetimeout]", category: "Settings", adminOnly: true },
  { id: "settingsCrossfade", name: "/settings crossfade", description: "Fade songs in and out so one melts into the next, 1 to 12 seconds", usage: "/settings crossfade [seconds]", category: "Settings", isNew: true, adminOnly: true },
  { id: "settingsPlayer", name: "/settings player", description: "Pin the player with its buttons to one channel, updated for every song", usage: "/settings player [channel] [off]", category: "Settings", isNew: true, adminOnly: true },
  { id: "settingsVoicechannels", name: "/settings voicechannels", description: "Restrict the bot to specific voice channels", usage: "/settings voicechannels", category: "Settings", adminOnly: true },
  { id: "settingsTextchannels", name: "/settings textchannels", description: "Restrict commands to specific text channels", usage: "/settings textchannels", category: "Settings", adminOnly: true },
  { id: "settingsLogchannel", name: "/settings logchannel", description: "Pick the channel for now-playing and bot logs", usage: "/settings logchannel", category: "Settings", adminOnly: true },
  { id: "rebind", name: "/rebind", description: "Rebind bot announcements to a different channel", usage: "/rebind [channel]", category: "Settings", adminOnly: true },
  { id: "settingsBlacklist", name: "/settings blacklist", description: "Block, unblock, or list users barred from the bot", usage: "/settings blacklist [add] [remove]", category: "Settings", adminOnly: true },
  { id: "settingsLanguage", name: "/settings language", description: "Pick the bot language for this server", usage: "/settings language", category: "Settings", adminOnly: true },
  { id: "settingsEmbedcolor", name: "/settings embedcolor", description: "Custom accent color for bot embeds", usage: "/settings embedcolor <hex>", category: "Settings", adminOnly: true },
  { id: "settingsWeeklycharts", name: "/settings weeklycharts", description: "Post a country's Top 50 in a channel every Monday", usage: "/settings weeklycharts [channel] [country] [off]", category: "Settings", adminOnly: true },
  { id: "settingsModules", name: "/settings modules", description: "Turn feature modules (economy, moderation, tickets…) on or off", usage: "/settings modules", category: "Settings", adminOnly: true },
  { id: "settingsCommands", name: "/settings commands", description: "Turn single commands off for members (or all of them)", usage: "/settings commands [disable] [enable] [everything]", category: "Settings", adminOnly: true },
  { id: "settingsStats", name: "/settings stats", description: "Music statistics for this server", usage: "/settings stats", category: "Settings", adminOnly: true },
  { id: "settingsReset", name: "/settings reset", description: "Reset every setting to default", usage: "/settings reset", category: "Settings", adminOnly: true },

  // Moderation (staff)
  { id: "ban", name: "/ban", description: "Ban a member for good or for a while, and delete their recent messages", usage: "/ban <user> [reason] [delete_messages] [duration]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "kick", name: "/kick", description: "Kick a member out of the server, with a reason in the mod log", usage: "/kick <user> [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "timeout", name: "/timeout", description: "Time a member out for 10m, 2h, 1d… up to 28 days", usage: "/timeout <user> <duration> [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "warn", name: "/warn", description: "Warn a member; warnings add up to an automatic timeout or kick", usage: "/warn <user> [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modUnban", name: "/mod unban", description: "Lift a ban, picking from the server's bans", usage: "/mod unban <user> [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modUntimeout", name: "/mod untimeout", description: "End a member's timeout early", usage: "/mod untimeout <user> [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modNote", name: "/mod note", description: "Add a private note about a member that only moderators see", usage: "/mod note <user> <text>", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modCases", name: "/mod cases", description: "Every case of a member, or the latest cases in the server", usage: "/mod cases [user]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modCase", name: "/mod case", description: "Show one case, change its reason or void a warning", usage: "/mod case <number> [reason] [void]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modLockdown", name: "/mod lockdown", description: "Pause invites and DMs during a raid, for up to 24 hours", usage: "/mod lockdown <on|off> [duration] [pause] [reason]", category: "Moderation", isNew: true, adminOnly: true },
  { id: "modConfig", name: "/mod config", description: "Mod-log channel, DMs to members and warning escalation rules", usage: "/mod config [log_channel] [log_off] [dm_members] [escalation]", category: "Moderation", isNew: true, adminOnly: true },

  // Premium
  { id: "premiumLink", name: "/premium link", description: "Link this server to your Patreon account", usage: "/premium link", category: "Premium", isPremium: true },
  { id: "premiumUnlink", name: "/premium unlink", description: "Unlink this server from your Patreon account", usage: "/premium unlink", category: "Premium", isPremium: true },
  { id: "premiumStatus", name: "/premium status", description: "Premium status for this server", usage: "/premium status", category: "Premium" },
  { id: "premiumList", name: "/premium list", description: "Every server linked to your Patreon account", usage: "/premium list", category: "Premium" },
  { id: "premiumConfig", name: "/premium config", description: "Set this server’s premium bitrate and bot identity", usage: "/premium config [bitrate] [identity]", category: "Premium", isPremium: true },
  { id: "patreonStatus", name: "/patreon status", description: "Your Patreon status and benefits", usage: "/patreon status", category: "Premium" },
  { id: "patreonSync", name: "/patreon sync", description: "Refresh your Patreon benefits", usage: "/patreon sync", category: "Premium" },
  { id: "patreonInfo", name: "/patreon info", description: "How Patreon benefits and linking work", usage: "/patreon info", category: "Premium" },
  { id: "perksView", name: "/perks view", description: "What the Free and Founder tiers include", usage: "/perks view", category: "Premium" },
  { id: "perksUser", name: "/perks user", description: "The premium perks on your account", usage: "/perks user", category: "Premium" },

  // Economy: one global wallet; the role shop is per server
  { id: "daily", name: "/daily", description: "Claim your daily coins; every day in a row pays more, and every seventh day brings a treasure chest", usage: "/daily", category: "Economy", isNew: true },
  { id: "fish", name: "/fish", description: "Fish for coins and collectibles in six rarities; better rods catch rarer fish", usage: "/fish", category: "Economy", isNew: true },
  { id: "hunt", name: "/hunt", description: "Hunt for game, wood and leather; better bows find rarer animals", usage: "/hunt", category: "Economy", isNew: true },
  { id: "mine", name: "/mine", description: "Mine ores, gems and stone; better pickaxes dig deeper", usage: "/mine", category: "Economy", isNew: true },
  { id: "craft", name: "/craft", description: "Craft rods, bows, pickaxes and supplies from the materials you gather", usage: "/craft [item] [amount]", category: "Economy", isNew: true },
  { id: "blackjack", name: "/blackjack", description: "Blackjack against the dealer with Hit, Stand and Double buttons", usage: "/blackjack <bet>", category: "Economy", isNew: true },
  { id: "duel", name: "/duel", description: "Challenge a member to a dice duel; both stakes are held until it ends", usage: "/duel <user> <bet>", category: "Economy", isNew: true },
  { id: "rob", name: "/rob", description: "Try to steal from a member's wallet; get caught and you pay a fine. Vaults are safe", usage: "/rob <user>", category: "Economy", isNew: true },
  { id: "quests", name: "/quests", description: "Daily and weekly quests, some for listening with Bypass, paid in coins, XP and chests", usage: "/quests", category: "Economy", isNew: true },
  { id: "rolesList", name: "/roles list", description: "The roles this server sells for coins", usage: "/roles list", category: "Economy", isNew: true },
  { id: "rolesBuy", name: "/roles buy", description: "Buy a role from this server's role shop", usage: "/roles buy <role>", category: "Economy", isNew: true },
  { id: "rolesAdd", name: "/roles add", description: "Put a role up for sale in this server's role shop", usage: "/roles add <role> <price>", category: "Economy", isNew: true, adminOnly: true },
  { id: "rolesRemove", name: "/roles remove", description: "Take a role off this server's role shop", usage: "/roles remove <role>", category: "Economy", isNew: true, adminOnly: true },
  { id: "ecoProfile", name: "/eco profile", description: "Level, wallet, vault, daily streak and season of you or another member", usage: "/eco profile [user]", category: "Economy", isNew: true },
  { id: "ecoInventory", name: "/eco inventory", description: "Your items, tools and catches; sell fish and game in one tap", usage: "/eco inventory [user]", category: "Economy", isNew: true },
  { id: "ecoCollection", name: "/eco collection", description: "Every fish, animal and ore found so far, by rarity", usage: "/eco collection [user]", category: "Economy", isNew: true },
  { id: "ecoUse", name: "/eco use", description: "Use a luck charm, bait, energy drink, repair kit or chest, or equip a tool", usage: "/eco use <item>", category: "Economy", isNew: true },
  { id: "ecoSell", name: "/eco sell", description: "Sell items to the shop for coins", usage: "/eco sell <item> [amount]", category: "Economy", isNew: true },
  { id: "ecoShop", name: "/eco shop", description: "Starter tools, supplies and vault expansions", usage: "/eco shop", category: "Economy", isNew: true },
  { id: "ecoBuy", name: "/eco buy", description: "Buy tools, supplies or a vault expansion from the shop", usage: "/eco buy <item> [amount]", category: "Economy", isNew: true },
  { id: "ecoMarket", name: "/eco market", description: "Browse the items other players sell, from every server", usage: "/eco market [item]", category: "Economy", isNew: true },
  { id: "ecoList", name: "/eco list", description: "Sell items to other players on the global market", usage: "/eco list <item> <quantity> <price>", category: "Economy", isNew: true },
  { id: "ecoListings", name: "/eco listings", description: "Your market listings and recent sales", usage: "/eco listings", category: "Economy", isNew: true },
  { id: "ecoSeason", name: "/eco season", description: "This month's season: your tier, your points and the rewards at the end", usage: "/eco season", category: "Economy", isNew: true },
  { id: "ecoDeposit", name: "/eco deposit", description: "Move coins into your vault, where nobody can rob them", usage: "/eco deposit [amount]", category: "Economy", isNew: true },
  { id: "ecoWithdraw", name: "/eco withdraw", description: "Take coins out of your vault", usage: "/eco withdraw [amount]", category: "Economy", isNew: true },
];

export const COMMAND_COUNT = commands.length;

/** Audio effects a server can switch on with /effects (its list and clear subcommands are not effects). */
export const EFFECT_COUNT = commands.filter(
  (c) => c.name.startsWith("/effects ") && c.name !== "/effects list" && c.name !== "/effects clear"
).length;

export const categories: Array<CommandCategory | "All"> = [
  "All",
  "Music",
  "Playlists",
  "Queue",
  "Controls",
  "Filters",
  "Info",
  "AI",
  "Utility",
  "Settings",
  "Community",
  "Moderation",
  "Premium",
  "Economy",
];

export const categoryDescriptions: Record<CommandCategory | "All", string> = {
  All: "Every command Bypass answers to",
  Music: "Start playback from YouTube, Spotify, SoundCloud, Tidal, Bandcamp, Twitch, radio or a file",
  Playlists: "Your collections, the server's playlists, and new-release alerts",
  Queue: "Reorder, trim, and inspect what plays next",
  Controls: "Transport, volume, seeking, and loops",
  Filters: "Audio effects that stack on the live stream",
  Info: "What is playing, lyrics, history, and stats",
  AI: "AI characters to talk to, and song ideas written with AI",
  Utility: "Help, latency, and invite links",
  Settings: "Server configuration for admins",
  Community: "Ranks, leaderboards, server stats, taste match, tickets, giveaways, starboard, invite counts and temporary voice rooms",
  Moderation: "Ban, kick, timeout and warn with numbered cases, a mod log and raid lockdown",
  Premium: "Patreon linking and premium configuration",
  Economy: "Coins, gathering, crafting, games, quests, seasons and a role shop",
};

export type UsageArg = keyof (typeof commandsCopy)["client"]["args"];

/**
 * Descriptive placeholders in `usage` mapped to their key under
 * commandsData.client.args. Single words in brackets are Discord option names,
 * which the bot does not localize, so they stay as Discord shows them; number
 * ranges such as [0-100] stay too.
 */
const USAGE_ARGS: Record<string, UsageArg> = {
  "song or URL": "songOrUrl",
  "on/off": "onOff",
  "off|track|queue": "loopModes",
  "language|auto": "languageOrAuto",
};

/**
 * A usage line with its placeholder words translated; the slash command,
 * subcommand and brackets stay literal. With a translator for commandsData.client:
 *   localizeUsage(cmd.usage, (key) => t(`args.${key}`))
 */
export function localizeUsage(usage: string, translateArg: (key: UsageArg) => string): string {
  return usage.replace(/([<[])([^>\]]+)([>\]])/g, (match, open: string, inner: string, close: string) => {
    const key = USAGE_ARGS[inner];
    return key ? `${open}${translateArg(key)}${close}` : match;
  });
}

