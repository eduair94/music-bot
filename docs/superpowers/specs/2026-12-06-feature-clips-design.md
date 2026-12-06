# Feature clips inside the bot — design

Date: 2026-12-06 · Status: approved by the owner 2026-12-06

## Intent

Bypass gets about one new server a day since the listings went live (9 since
2026-11-28, mostly `direct`, plus top.gg, discord.bots.gg, discordforge), and
nearly all of them play a song. The leak is right after: 3 of those 9 kicked
the bot within 5–18 minutes, and about 20 older servers keep the bot but never
use it. Only 1–2 servers are active on a given day.

The owner wants people to start using the bot and keep using it, left the
how to us, and picked the approach below ("A"). The bet: people leave because
in the first minutes they don't see how to drive the bot or what makes it
different (live lyrics, /guess, AI radio, the player panel). Short clips of the
real bot, shown at the right moment, teach that without reading.

## Goals

- A new server sees, in the welcome message, how to play its first song.
- Anyone opening `/help` sees what each area of the bot looks like in action.
- During a real session, a server that has not tried a standout feature gets
  one short "Did you know?" card with that feature's clip.
- We can tell whether a tip led to the feature being used, and whether first
  sessions last longer, from data we already collect.

## Non-goals

- Getting new servers (social posting, ads). The vertical exports below make
  that cheap later, but nobody posts anything as part of this work.
- Clips on the website landing page (it is at Lighthouse 100; see
  landing-perf decisions). The site only *hosts* the files.
- A "play a sample now" button (approach B, not chosen).
- Re-engaging the ~20 dormant servers (separate, owner-approved message later).

## Anti-goals (failure even if it works)

- Feeling spammy: more than one tip per session, tips in a guess game, pings,
  tips that stay forever, tips in servers that turned bot posts off.
- Clips that show something the bot does not do today, or mocked UI. Every
  clip is a real capture of the current production bot (see
  bot-claims-vs-reality).
- Anything that slows `/play`, `/help` or the welcome, or breaks them if the
  media host is down.
- Other people's names, avatars or servers visible in a clip.
- Command text that trips Discord's App Directory word check (tips are
  messages, not command payloads, but any new command option is checked by
  `tests/unit/commandLanguage.test.ts`).

## Approaches considered

- **A. Clips in the bot at the right moment (chosen).** Welcome, `/help`
  categories, and a contextual tip after a few songs. Hits the first session,
  where we lose people, and surfaces the features that bring people back.
  Does not bring new servers.
- **B. "Try it now" button instead of clips.** The bot joins your voice
  channel and plays something at once. Doing beats watching, but the servers
  that left had already played music, and it shows no features.
- **C. Social first (TikTok/Shorts), bot later.** Brings new people but does
  nothing for the first-minutes churn and depends on the owner posting often.

A was picked; every take is also exported vertically so C is cheap later.

## What gets built

### 1. The clips (real captures)

Five takes of the production bot in a private test server, captured in the
OMEN 15 Chrome (Discord web, owner's session) the same way the App Directory
screenshots were (memory: discord-app-directory → MEDIA):

| id | shows | used in |
|----|-------|---------|
| `first-song` | typing `/play`, autocomplete, panel appears and plays | welcome, help "music" |
| `panel` | pause / skip / loop / volume on the player panel | help "queue", tip |
| `lyrics` | live synced lyrics following the song | help "info", tip |
| `guess` | a /guess round: clip plays, someone answers, score | help "other", tip |
| `radio` | `/radio` with an AI prompt, songs start | tip (help "music" keeps `first-song`) |

Format, per clip:
- **In Discord:** looping GIF, muted, 6–10 s, about 800 px wide, **≤ 4 MB**
  (inline, mobile data). Discord autoplays GIFs; it does not autoplay MP4.
- **Also exported:** MP4 16:9 (site, socials) and MP4 9:16 vertical (crop of
  the panel area with padding). Exports only; nothing is published.
- **No burned-in text.** The bot speaks 28 languages; the caption lives in the
  message (localized), the clip shows only Discord UI. Discord UI language in
  the capture is English.
- Test server and accounts only: no third-party names or avatars on screen.

Files are committed under `dashboard/public/media/clips/<id>.gif` (and
`.mp4`, `-vertical.mp4`) and served from
`https://bypassmusicbot.com/media/clips/<id>.gif` behind the existing
Cloudflare edge cache. Raw captures and the compose script go to
`C:/Users/Public/bypass-assets/clips/` like the directory shots.

### 2. A clip registry (bot)

One module (e.g. `shared/clips.ts`) maps clip id → URL, the feature it
teaches, and the i18n key of its caption. Everything below reads from it, so
adding or replacing a clip is one entry. URLs carry a version query
(`?v=<n>`) so a re-shot clip is not served stale by Discord's media proxy or
the edge cache.

### 3. Welcome message

`buildWelcome` (services/welcome.ts) adds a Components V2 media gallery with
`first-song` right after the body text, captioned with a localized line ("This
is all it takes: /play and a song name."). Buttons and the fleet block stay as
they are.

### 3b. Activation nudge

The existing activation nudge (services/growth/activation.ts, servers that
joined but never played) carries the same `first-song` clip: same goal, same
asset.

### 4. `/help`

`buildHelp` (services/helpMenu.ts): when a category with a clip is selected,
its clip appears above the command list (music → `first-song`, queue →
`panel`, info → `lyrics`, other → `guess`). The overview page keeps no clip so
it stays short. The ephemeral reply and the select-menu update are unchanged
otherwise.

### 5. "Did you know?" tips

When the **3rd song of a session** starts (the session count already exists
in services/growth/nudge.ts, `countSessionTrack`), the bot may post one tip
card in the player's text channel:

- Picks a feature among `lyrics`, `guess`, `radio`, `panel` that this server
  has **not used in the last 30 days**. "Used" counts both the slash command
  and the buttons that reach the feature (🎤 lyrics / live lyrics buttons for
  `lyrics`, any player-panel button for `panel`). Button presses are not
  recorded today, so the bot records a per-server "feature used" signal
  (`feature:<id>` → last-used date) on command and button use; the same signal
  feeds the digest below. No unused feature → no tip.
- Card: the clip, one localized line saying what it is and the command to try
  (clickable mention), and a small "Turn off tips" button visible to all but
  only effective for members with Manage Server.
- **Limits:** at most one tip per session; at most one per server every
  3 days across all fleet instances (Redis `SET NX EX`, same pattern as the
  share nudge); each feature's tip at most twice per server ever; deletes
  itself after 10 minutes; never during a guess game; never pings.
- **One extra bot post per session:** a tip and the share nudge never both
  post in the same session (shared per-session flag; whichever comes first
  wins, the nudge's own 14-day rule unchanged).
- **Respects settings:** skipped when `announceNowPlaying` is off (same rule
  as the share nudge) or when the new `tips` setting is off.
- Must not delay playback: runs fire-and-forget after `playerStart`, with
  timeouts on Redis/Mongo like the nudge.

### 6. Setting

New guild setting `tips` (default on) in the shared settings type and model,
toggled from `/settings` and from the dashboard settings screen, plus the
tip card's own button. Dashboard and bot share the settings type, so both get
it.

### 7. Measurement

- Each tip posted records a guild event `tip_shown` with the feature (the
  `preset` field of guild events is the existing free-text slot; builder may
  add a dedicated field instead).
- The Monday growth digest adds one line: tips shown in the week, and how many
  were followed by use of that feature (command or button, same signal as
  above) in the same server within 7 days.
- First-session churn (left within an hour of joining) is already derivable
  from `guildacquisitions`; the digest shows it before/after this ships.

## Constraints

- Discord: Components V2 media gallery with an external URL; the bot must have
  Embed Links (already required by the welcome channel picker). If the media
  URL fails, Discord shows the message without media: no code path may depend
  on the clip loading.
- i18n: every new string in `locales/en.json`, translated to the other 27 bot
  locales with the existing translation flow before deploy.
- Deploy: fleet + dashboard together
  (`--profile fleet up -d --build bot bot-2 bot-3 bot-4 dashboard`); dashboard
  boot purges the edge cache.
- Tests: unit tests for tip eligibility (pure logic: feature choice, limits,
  settings, guess game) and for the welcome/help builders including the media
  gallery; existing suites stay green.
- Heavy work (builds, test suites) on `srv`; capture on the OMEN 15 browser in
  a window of our own, closed afterwards.

## Decided by the owner

- Approach A, with vertical exports so C is cheap later.
- The aim is first-session use and retention, not acquisition.
- The owner's own Discord account (name, avatar) may appear in the clips;
  captures run in their session. The `/guess` take uses that one account
  answering (no second account).

## Our calls (owner can override)

- GIF loops for Discord (autoplay), MP4 only as export.
- Captions in the message, not in the clip.
- Tip after the 3rd song, 3-day cooldown, twice per feature ever.
- Tips on by default, three ways to turn them off.
- A tip and the share nudge never post in the same session.
- Feature use counts buttons too (new lightweight signal).
- The activation nudge also gets the `first-song` clip.

## Left to the builder

- Exact capture choreography and timing of each take; GIF palette/fps tuning to
  hit the size budget.
- Where the clip registry lives and its exact shape.
- How "feature used" is computed (botevents query vs a Redis set updated on
  use), as long as it is cheap and survives restarts.
- Whether private (linked) bots show tips (default: yes, they are real
  servers; the setting covers the rest).
- Copy of the captions, in the bot's existing voice.
