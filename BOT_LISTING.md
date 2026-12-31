# Bot listing kit

Everything needed to list **Bypass Hi-Fi Music Bot** on bot directories. Every claim below is something the bot does today (checked 2026-11-26). Keep it that way: reviewers test the bot, and users who find a missing feature leave.

## Facts for the forms

| Field | Value |
|---|---|
| Bot / application ID | `1315125264786653225` |
| Name | Bypass Hi-Fi Music Bot |
| Prefix | `/` (slash commands only; no message prefix) |
| Help command | `/help` |
| Library | discord.js (TypeScript) |
| Invite URL | `https://bypassmusicbot.com/invite?ref=<site code>` — one code per site so joins are attributed (top.gg `topgg`, discordbotlist.com `discordbotlist`, discord.bots.gg `discordbotsgg`, botlist.me `botlistme`, voidbots.net `voidbots`, discordlist.gg `discordlistgg`, discord.place `discordplace`, radarcord.net `radarcord`, thediscordlist.com `thediscordlist`). See docs/growth/README.md. Lists that only accept a discord.com link: add `&integration_type=0&response_type=code&redirect_uri=https%3A%2F%2Fbypassmusicbot.com%2Finvite%2Fadded&state=<code>` (code must be in REF_LABELS). |
| Website | https://bypassmusicbot.com |
| Support server | https://discord.gg/KwKwtasGZE (permanent invite) |
| Privacy policy | https://bypassmusicbot.com/privacy |
| Terms | https://bypassmusicbot.com/terms |
| Source | https://github.com/eduair94/music-bot |
| Premium | Optional. Founder on Patreon ($3/month): 24/7, studio quality, priority queue (10 songs at a time), 1,000-song queue, 500 saved playlists, no song-length limit. Voting unlocks 24/7 and studio quality for 12 h. |
| Permissions | 10 permissions, no Administrator or moderation. View/Send/Send in Threads/Embed/Read History in text; Connect/Speak/Voice Activity/Request to Speak in voice; Set Voice Channel Status. Each one explained at /install#permissions. |
| Tags | Music, Radio, Spotify, YouTube, Lyrics, 24/7, Playlists, Multilingual |
| Languages | 28: English, Spanish, Portuguese (BR), French, German, Italian, Dutch, Polish, Russian, Ukrainian, Turkish, Arabic, Persian, Japanese, Korean, Chinese (Simplified, Singapore, Traditional), Thai, Vietnamese, Indonesian, Czech, Bulgarian, Greek, Romanian, Swedish, Norwegian, Māori |

## Short descriptions

- **≤ 140 chars (top.gg):** Hi-fi music with a button player: YouTube, Spotify, Apple Music, Deezer. Spotify charts of 72 countries, lyrics, 24/7.
- **≤ 191 chars (discordbotlist.com, botlist.me):** Hi-fi music with a button player: YouTube, Spotify, SoundCloud, Apple Music, Deezer, Tidal. Live radio, podcasts, lyrics, Spotify charts of 72 countries, 24/7. No setup.
- **≤ 200 chars (discords.com):** Same as above.

## Long description (Markdown)

```markdown
# 🎶 Bypass: hi-fi music for your server

Join a voice channel and type **/play** with a song name or a link. Results show up while you type, so you pick the exact song before it plays. No setup.

It plays **YouTube, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch, Mixcloud** links and playlists, plus internet radio and direct audio links.

## What you get
- **Button player**: previous, pause, skip, loop, shuffle, volume and autoplay without typing commands. The buttons keep working for as long as the music plays
- **Live lyrics** that follow the song, or full lyrics with /lyrics
- **Autoplay**: when the queue ends, it keeps playing similar songs. **/radio <song>** starts an endless station from one song
- **/station**: thousands of live internet radio stations, found by name, country or genre
- **/podcast**: any podcast's latest episode, or the one you pick
- **/party**: your voice channel votes on the next song
- **/dj**: DJ-only mode, DJ roles and forced skips; everyone else's skip becomes a vote
- **/charts**: today's Spotify Top 50 or Viral 50 of 72 countries, one command
- **/songinfo**: plays, BPM, key and credits of the current track
- **/guess** and **/game**: a music quiz and music games you play together in voice
- **Listener levels**: everyone listening earns XP; **/user profile** shows your listening card
- **Effects**: bass boost, nightcore, vaporwave, 8D, karaoke and more
- **24/7 mode** (free on your first day) and studio-quality audio (vote or Premium)
- **Server playlists** and a web dashboard to control the queue
- **28 languages**: each member sees the bot in their own Discord language

## Optional modules
Music comes first. Optional modules add moderation, an economy, ranks, tickets, giveaways, a starboard and AI characters. Admins switch off any of them with /settings modules or on the dashboard.

## Permissions
It installs with only the 10 permissions music needs. No Administrator.

## Free, with optional perks
Voting unlocks 24/7 mode and studio quality for 12 hours. Founder supporters ($3/month on Patreon) keep them permanently.

Support: https://discord.gg/KwKwtasGZE · Website and command guide: https://bypassmusicbot.com
```

## Plain-sentence description (bots.ondiscord.xyz forbids lists and pipes)

Bypass is a music bot that plays YouTube, Spotify, SoundCloud, Apple Music and Deezer in your voice channel with a button player that keeps working all session. Search results appear while you type in /play, autoplay keeps related songs going when the queue ends, and /radio starts an endless station from one song. The /charts command plays today's Spotify Top 50 or Viral 50 of 72 countries, and /songinfo shows a song's Spotify plays, tempo, key and credits. It shows lyrics, applies effects such as bass boost and nightcore, saves playlists, and can stay in your channel around the clock. Server admins can set a DJ role, allowed channels and limits, and every member sees the bot in their own language, with 28 to choose from.

## Reviewer note

Slash commands only. To test: join a voice channel, run `/play song:never gonna give you up`, then use the buttons on the player card. `/help` lists every command. Premium is not needed for review; to try 24/7, vote once on this site, then run `/247`.

## Status (2026-11-26)

Support invite switched to discord.gg/KwKwtasGZE (lands in #welcome) on top.gg, discordbotlist.com, discord.bots.gg, voidbots.net, discordlist.gg and radarcord.net. Still on the old hjJQKp5zDU (works, lands in #tickets): discord.place (Cloudflare blocks automation; edit from the owner's browser).

| Site | State | Wired |
|---|---|---|
| top.gg | Listed; copy, tags, 18 languages, support invite and repo updated | v1 token (stats + command sync), signed vote webhook verified (200 signed / 401 forged) |
| discordbotlist.com | Listed; copy, tags, invite and support updated | API token set (stats + 54 commands synced), vote webhook + secret set |
| discord.bots.gg | Listed; copy updated | API key set, stats posting (200) |
| botlist.me | **Approved 2026-12-12** (their staff tested the bot in a "Botlist.me Staff" server that day, 12:01 UTC). Page https://botlist.me/bots/1315125264786653225; 12-12 edit: website `?utm_source=botlistme`, invite `bypassmusicbot.com/invite?ref=botlistme`, support discord.gg/KwKwtasGZE, long-description links on the new domain (checked through api.botlist.me) | Owner: copy "Bot Auth Token" (edit page, first field) to box83 `.env` `BOTLISTME_TOKEN` (stats post already wired); vote webhook needs `BOTLISTME_WEBHOOK_SECRET` set on both sides |
| voidbots.net | Submitted, pending review. Owner joined their server (required; leaving removes the bot) | Token + webhook after approval |
| discordlist.gg | Approved, live at https://discordlist.gg/bot/1315125264786653225. Stats: DISCORDLISTGG_TOKEN in prod .env since 2026-11-29 (PUT guilds 200). Invite: the edit form only accepts discord.com links, so since 2026-11-29 it is the raw OAuth URL plus `response_type=code&redirect_uri=https%3A%2F%2Fbypassmusicbot.com%2Finvite%2Fadded&state=discordlistgg` (redirect registered in the Developer Portal; a0c3e4e) | Joins attributed as discordlistgg via the exact guild id |
| radarcord.net | Submitted, "Not Approved" (pending review). Owner joined their server | Token after approval |
| bots.ondiscord.xyz | Closed: "Submissions are currently closed, you may only resubmit bots" | — |
| discords.com | Broken on their side: `/bots/api/bot/<id>/actions/check` answers `no_matches` for every unlisted bot (tested with other well-known bots) | Retry when they fix it |
| discord.place | Submitted 2026-11-26 from the owner's Chrome (POST → 200; average approval ~5.5 h). Owner joined their server (required) | API key after approval; the bot posts at most once per 6 h |

### Round 2 (2026-11-29)

Ownership checks on these sites read a code from the app's Description (About Me, max 400 chars). Codes were added through the Discord API (`PATCH /applications/@me` with the bot token) and removed right after each check; the description is back to its normal text.

| Site | State | Notes |
|---|---|---|
| botboard.gg | **Live** (no review queue): https://www.botboard.gg/bots/bypass-hi-fi-music-bot | Ranked by a health score, not votes. Invite `ref=botboard`. Stats API not wired yet. |
| discordforge.org | Submitted, manual review 1–7 days | Invite is generated from permissions (exact 10 perms, 281754186370048), so no `ref=`; website has `utm_source=discordforge`. Has vote webhooks + stats API (not wired). |
| justdiscord.org | Bot **and** support server submitted, both "waiting for a moderator" | Owner joined their server (required). Their bot "JD" was added to the support server with Create Invite only (it makes the listing invite). Link the support server to the bot listing once both are live. |
| discordextremelist.xyz | Submitted (page exists, pending) | Joined their server via OAuth (`guilds.join`). Marked "uses AI" for /ai. "Manage Token" on the bot page for stats. |
| thediscordlist.com | Submitted, in review queue | Owner joined their server (required). Tags #spotify #youtube, category Music. |
| alternativeto.net | Submitted (free queue: "several thousand apps, may not be reviewed for a long time"); listed as an alternative to Rythm, Jockie Music, Vocard, Chip Bot | Account airaudoeduardo (Google sign-in). Priority review is paid; not bought. |
| voidbots.net | Still "not verified" by their team; invite changed to `ref=voidbots`, website added | Vote webhook form is ready (needs `VOIDBOTS_WEBHOOK_SECRET` in dashboard `.env`). |
| disboard.org | Support server form filled, **blocked**: Cloudflare challenges every POST from the automated browser | Owner submits by hand: English, tags music, music-bot, bot-support, discord-bot, community. Bump with `/bump` every 2 h, no auto-bump. |
| saashub.com | Submitted 2026-11-29, **verified** (status ACTIVE, re-verify quarterly), free queue "one week to a few months" | Account admin@checkleaked.cc (login link mail → shellixs750). Competitors: Fredboat, Vexera, Hydra Bot, Groovy Bot, Rhythm Bot, BMO, MusicBot4You, AMP Music. Pricing freemium ($3/mo), description, status page, logo and 3 screenshots (home, commands, compare) set. |

### Check of 2026-12-11 (public pages and APIs, no sign-in)

| Site | Seen | Next |
|---|---|---|
| discordforge.org | **Listed** in their catalog (API: 40 servers, 0 votes, 0 reviews); brought 1 join (11-29) | Vote webhook / stats API when a token is made |
| saashub.com | **Live** at https://www.saashub.com/bypass-music-bot | — |
| discordextremelist.xyz | Still `approved: false`. Links moved to bypassmusicbot.com on 12-11 (invite `?ref=del`, website `utm_source=del`, privacy, long description), from the servidor Chrome; the public page shows no old-domain link | Wait for approval |
| voidbots.net | Page live; 6 clicks, 0 joins in 12-04..12-10 | — |
| alternativeto.net | Still 404 (free queue) | — |
| botlist.me, justdiscord.org, thediscordlist.com | No public page (still in review or dropped) | Check with a Discord sign-in |
| botlist.me (12-12) | **Approved** (api.botlist.me `Approved: true`, Servers 0 until the token is set) | See its row above |
| radarcord.net | Site answers 502 | Retry |
| infinitybots.gg | Site gone (LiteSpeed 404) | Not a candidate |

### Check of 2026-12-13

| Site | Seen | Next |
|---|---|---|
| discord.place | **Approved** (api.discord.place `verified: true`, 25 servers, 0 votes). Its invite is the raw discord.com link (joins count as "direct"); the description still links music-bot.checkleaked.com and the old support invite hjJQKp5zDU | Owner, from his own browser (Cloudflare 403s the manage page's scripts in the servidor Chrome): invite `https://bypassmusicbot.com/invite?ref=discordplace`, website `https://bypassmusicbot.com/?utm_source=discordplace`, support discord.gg/KwKwtasGZE; then an API key → `DISCORDPLACE_TOKEN` |
| discordextremelist.xyz | Bot page 200; the v1/v2 APIs answer 404 for it | Wait for approval |
| justdiscord.org, thediscordlist.com | Still no public page | Check with a Discord sign-in |
| radarcord.net | Still 502 | Retry |
| discords.com (new) | Signed in with Discord (identify) in the servidor Chrome; step 1 of /bots/add answers "We have not found a bot with this ID registered to the Discord API" for 1315125264786653225 (same as before) | Not listable from here; retry in a month |
| bots.ondiscord.xyz (new) | Signed in with Discord (identify); /me/submit: "Submissions are currently closed, you may only resubmit bots" | Not a candidate while closed |

### Check of 2026-12-14

| Site | Seen | Next |
|---|---|---|
| discordextremelist.xyz | v2 API now answers 200 for the bot (`approved: false`); links on the new domain (`ref=del`) | Wait for approval |
| discord.place | Still the raw discord.com invite (joins land as "direct") and a music-bot.checkleaked.com link in the description | Owner, as in the 12-13 row |
| botlist.me | Approved; invite `ref=botlistme` | Owner: `BOTLISTME_TOKEN` |
| justdiscord.org, thediscordlist.com | Still 404 | Check with a Discord sign-in |
| radarcord.net | Still 502 | Retry |
| discordlabs.org (new) | Now a site for its own bots (bots.discordlabs.org redirects there), no public bot list | Not a candidate |
| discordbotreviews.com / wumpus.store (new) | Review site; bot pages come from its own data, no submission form, reviews must come from users | Not a candidate (never review our own bot) |
| listcord.gg, bladelist.gg, discord.boats, discordapps.dev, dbots.fun (new) | No answer (dead) | Not candidates |

### Check of 2026-12-15

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | Summary and description listed none of the 3.5.0 features | Summary names live radio stations and podcasts; description gains /station, /podcast, /party and "24/7 free on your first day" (Default description, served in every locale; checked through the public directory API) | Keep in step with live features |
| radarcord.net | Site back (200); API `verified: true` (approved), `guilds: 0`; invite was the raw discord.com link, website the old domain | Signed in with Discord (servidor Chrome): invite = discord.com OAuth with `state=radarcord`, website `?utm_source=radarcord`, description adds /station, /podcast, /party; checked on the public page and API. Its category list saves as `[null]` whatever is picked | Owner: API token → box83 `.env` `RADARCORD_TOKEN` (stats call already wired) |
| voidbots.net | Website and invite still on music-bot.checkleaked.com | Invite → `https://bypassmusicbot.com/invite?ref=voidbots`, website `?utm_source=voidbots&utm_medium=botlist` (checked: /invite redirect and page link). The long-description edit did not persist (its editor ignores a scripted value) | Description by hand when next there |
| botlist.me, discord.place | Approved and wired (API: 43 servers on discord.place) | — | — |

### Check of 2026-12-16

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | Listener levels (live 12-16, 871c36a) missing; 47 servers | Description gains "Listener levels: everyone listening earns XP; **/user profile** shows your listening card" (portal, servidor Chrome; public API es-ES showed it at once, en-US cached) | Swap a media capture for a real /user profile card |
| bypassmusicbot.com catalogue + llms.txt | /user left out as "settings not applied" | /user profile + /user leaderboard listed in 10 locales, llms.txt names the levels (370bdbb); /user poster stays out until posters are on | — |
| DEL, SaaSHub, radarcord, discordforge, justdiscord, thediscordlist | 200, 200, API 200, 308, 404, 404 | — | No new lists: 0 joins from lists in 5 weeks |

### Check of 2026-12-17

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 4.0.0 "all in one" (live 12-17) missing: new sources and the optional modules; 46 servers | Summary: "Hi-fi music first", Tidal/Bandcamp/Twitch/radio, "Optional games, economy, moderation and tickets". Description: the 10 sources + radio and direct links, /dj, /game, an "Optional modules" section (moderation, economy, ranks, tickets, giveaways, starboard, AI characters; off with /settings modules) and the permission line now says modules ask for what they need (portal, servidor Chrome; public API es-ES at once, en-US cached) | Not claimed: Newgrounds, Tidal mixes, Last.fm |
| DEL, radarcord API, discordforge, SaaSHub, botlist.me API, justdiscord, thediscordlist | 200, 200, 200, 200, 200, 404, 404 | — | No new lists (0 joins from lists in 6 weeks) |


### Check of 2026-12-31

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 170 servers (162 on 12-30), text current | - | - |
| SaaSHub, botlist.me API, radarcord API, thediscordlist /bypass, DEL page | 200 | - | - |
| justdiscord | 403 to a plain request | - | - |
| discordbotlist.com | Text not opened again | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-30

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 162 servers (147 on 12-29) | Detailed description saved: The Pass is in, Vimeo is out (its links do not play today); the public API answers with the new text | - |
| SaaSHub, botlist.me API, radarcord API, thediscordlist /bypass, DEL API | 200 | - | - |
| top.gg, justdiscord | 403 to a plain request | - | - |
| discordbotlist.com | Text not opened again | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-29

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 147 servers (136 on 12-28), 4.0.0 text | - | - |
| SaaSHub, botlist.me API, discordforge, radarcord, thediscordlist /bypass, DEL page | 200 | - | - |
| DEL API | 404, its page answers 200 | - | Look at the page if it is still so next week |
| justdiscord | 403 (404 on 12-28) | - | - |
| discordbotlist.com | Text not opened again | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-28

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 136 servers (121 on 12-27), 4.0.0 text | - | - |
| DEL, SaaSHub, botlist.me API, discord.place API, discordforge, radarcord, thediscordlist /bypass, discordbotlist.com page | 200 | - | thediscordlist and radarcord: API token (owner) |
| justdiscord | 404 | - | - |
| discordbotlist.com | Text not opened again | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-27

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 121 servers (114 on 12-26), 4.0.0 text | - | - |
| DEL, SaaSHub, botlist.me API, discord.place API, discordforge, radarcord, thediscordlist /bypass | 200 | - | thediscordlist and radarcord: API token (owner) |
| justdiscord | 404 | - | - |
| discordbotlist.com | Not opened again | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-26

| Site | Seen | Done | Next |
|---|---|---|---|
| Discord App Directory | 114 servers (103 on 12-25), 4.0.0 text | - | - |
| thediscordlist.com | Live at /bypass | - | Commands and server count through its API: token (owner) |
| DEL, botlist.me API, discordforge, radarcord API, SaaSHub, discord.place API | 200 | - | - |
| justdiscord | 404 | - | - |
| discordbotlist.com | Page moved (301), text not checked | - | Owner: captcha on save, as on 12-22 |

### Check of 2026-12-25

| Site | Seen | Done | Next |
|---|---|---|---|
| thediscordlist.com | Live, 104 servers, 0 upvotes | Banner (1200x240, the site's festival bill; its form keeps showing "No custom banner" after saving, the public page shows it) and three "See it in action" tiles: `/radio station:Lo-fi`, `/ai radio`, `/party`, with the bot's own replies | Commands and server count through its API: token (owner) |
| Discord App Directory | 103 servers (95 on 12-24), 4.0.0 text | - | - |
| discordbotlist.com | Same as 12-22 | - | Owner: captcha on save |
| SaaSHub, botlist.me API, justdiscord | 200, 200, 404 | - | - |

### Check of 2026-12-24

| Site | Seen | Done | Next |
|---|---|---|---|
| thediscordlist.com | Live; 1.2K impressions, 22 "add" clicks on its dashboard | Five captures of the live bot (`assets/directory`), tags `#radio` and `#247` added, short address https://thediscordlist.com/bypass, 104 servers. Saved and seen on the public page; its moderators check new screenshots | Banner and "features" tiles (free); stats API token (owner) |
| Discord App Directory | 95 servers (79 on 12-23), 4.0.0 text | — | — |
| discordbotlist.com | Page 200, still the November text | — | Owner: same as 12-22 (captcha on save) |
| DEL, SaaSHub, discordforge, radarcord, justdiscord | 200 (`approved: false`), 200, 200, 200, 404 | — | — |

### Check of 2026-12-23

| Site | Seen | Done | Next |
|---|---|---|---|
| thediscordlist.com | **Approved and live** (404 until 12-22). Last 7 days on its dashboard: 1.2K impressions, 87 page views, 21 "add" clicks (about 78 the week before, when 10 servers joined in all: most are programs). Its invite had no code, so its joins counted as "direct" | Signed in with Discord (servidor Chrome) and saved: short and long description above, website `?utm_source=thediscordlist`, invite with `state=thediscordlist`, Freemium, 94 servers, library. Checked on the public page | Add screenshots and a banner; its stats API needs a token (owner) |
| Discord App Directory | 79 servers (66 on 12-22), 4.0.0 text | — | — |
| discordbotlist.com | Still the November text and the old domain | — | Owner: same as 12-22 (captcha on save) |
| DEL, SaaSHub, botlist.me, discord.place, radarcord, discordforge, justdiscord | 200 (not approved), 200, 200 (96 servers), 200 (92), 200, 200, 404 | — | — |

### Check of 2026-12-22

| Site | Seen | Done | Next |
|---|---|---|---|
| discordbotlist.com | **First joins from a bot list in 7 weeks: 2 servers on 12-22 (9 and 7 members, both played).** Its listing still had the November text and the old domain (website, invite `redirect_uri`, vote webhook; all three work through the old domain) | Edit form filled in the servidor Chrome with the texts above and the new domain; saving asks for a captcha, so nothing was saved | Owner: https://discordbotlist.com/bots/1315125264786653225/edit → paste the short and long description above, website `https://bypassmusicbot.com/?utm_source=discordbotlist&utm_medium=botlist`, replace `music-bot.checkleaked.com` with `bypassmusicbot.com` in the invite and webhook fields, captcha, Edit |
| Discord App Directory | 66 servers (50 on 12-20), 4.0.0 text | — | — |
| DEL, SaaSHub, botlist.me API, discordforge, justdiscord, thediscordlist | 200, 200, 200, 308, 404, 404 | — | — |

The OMEN 15 Chrome's Discord session (deadair3729) had **logged out** on 12-11 ("Please log in again"
on discord.com and the Developer Portal). **The servidor Chrome is signed in to Discord as deadair3729**
(checked 12-11): use it (`chrome-servidor` MCP, one tab, close it after) for Discord-login lists.
discord.me (`/bot/add`) authorizes through Discord there, then Cloudflare shows a "verify you are human"
checkbox that automation must not solve: the owner submits it by hand (music category, invite
`?ref=discordme`), like Disboard.

Contact address for listings: **bypass@checkleaked.com** (Cloudflare Email Routing → shellixs750@gmail.com, since 2026-11-29; replaced the old Namecheap forwarding MX on checkleaked.com).

## Where to list it

Approval needs an owner login on each site. Order by reach:

| Site | Submit at | Notes |
|---|---|---|
| top.gg | https://top.gg/bot/new | ~1 week review. After approval: Project → Integrations & API → create a v1 token → `TOPGG_TOKEN`; Webhooks → URL below, secret → `TOPGG_WEBHOOK_SECRET`. Max 3–5 vote-locked commands (we have one: /247). |
| discordbotlist.com | https://discordbotlist.com/bots/new | Token → `DISCORDBOTLIST_TOKEN`; webhook secret → `DISCORDBOTLIST_WEBHOOK_SECRET`. |
| discord.bots.gg | https://discord.bots.gg/bots/add | Token → `DISCORDBOTSGG_TOKEN`. Owner must stay in their server. No voting. |
| discords.com | https://discords.com/bots/add | Token → `DISCORDS_TOKEN`; webhook secret → `DISCORDS_WEBHOOK_SECRET`. |
| botlist.me | https://botlist.me/add | Token → `BOTLISTME_TOKEN`; webhook → `BOTLISTME_WEBHOOK_SECRET`. Owner must join their server. |
| discordlist.gg | https://discordlist.gg | Token → `DISCORDLISTGG_TOKEN`. |
| voidbots.net | https://voidbots.net | Token → `VOIDBOTS_TOKEN`; webhook → `VOIDBOTS_WEBHOOK_SECRET`. |
| discord.place | https://discord.place | Token → `DISCORDPLACE_TOKEN` (the bot posts at most once per 6 h; more gets the key revoked). |
| radarcord.net | https://radarcord.net | Token → `RADARCORD_TOKEN`. |
| bots.ondiscord.xyz | https://bots.ondiscord.xyz | Use the plain-sentence description. Token → `BOTSONDISCORD_TOKEN`. |

**Skip:** omniplex.gg (ex-Infinity Bot List) rejects YouTube music bots. discordservices.net, disforge.com, discord-botlist.eu and wonderbotlist.com are dead. The Discord App Directory needs a verified app, which opens around 75 servers.

## Wiring after approval

1. Put each site's API token in the **bot** `.env` (names above). The bot posts the server count every 30 minutes and syncs its command list to top.gg and discordbotlist.com.
2. Put each webhook secret in the **dashboard** `.env`. Vote webhook URLs:
   - top.gg: `https://bypassmusicbot.com/api/webhooks/vote/topgg` (v1 signed webhooks and the legacy secret both work)
   - discordbotlist.com: `.../api/webhooks/vote/discordbotlist`
   - discords.com: `.../api/webhooks/vote/discords`
   - botlist.me: `.../api/webhooks/vote/botlistme`
   - voidbots.net: `.../api/webhooks/vote/voidbots`
   - discord.place: `.../api/webhooks/vote/discordplace`
3. Optional: `VOTE_LOG_WEBHOOK_URL` (dashboard) = a Discord channel webhook in the support server, to thank voters publicly.
4. `/vote` and the Vote button in `/help` appear automatically once a site's token is set.
