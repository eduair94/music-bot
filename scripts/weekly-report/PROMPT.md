# Bypass weekly report (headless run)

You are running unattended, started by the Windows task `Bypass-Weekly-Report`
through `scripts/weekly-report/run.ps1`. Nobody will answer questions: make
reasonable calls and note them in the report. Write the report in **Spanish
(rioplatense)**, plain and direct; the reader is the owner.

Inputs (paths are given in the first lines of the user message):
- `DATA_JSON`: this week's bot data, produced by `collect-bot.js` inside the
  prod container (funnel, usage, plays, commands, errors, joins/leaves, votes,
  website assistant, daily snapshots). `events.trackEnds` says how songs
  ended (`finish`, `skip`, `error`, and `stop` by reason: `stopped` = someone
  stopped the music, `emptyChannel` = everyone left the voice channel,
  `disconnect` = the bot was disconnected, `removed` = the bot was kicked
  while a song played, `restart` = a deploy) with the average seconds a song
  had played. Read `removed` and short `emptyChannel` stops next to the
  week's leaves: they are how a first session went wrong.
  `events.refused` lists the commands the bot answered but did nothing for
  (`play` + `notInVoice`, `247` + `premium:stay_24_7`), with how often (`n`)
  and in how many servers (commands typed in a direct message count in `n`
  and are no server): what people tried and could not do. `noBotFree` =
  no Bypass of the fleet could take the member's channel: mostly the
  server's only Bypass playing for people in another channel (demand for a
  second bot there), but also the server's channel rules keeping every bot
  out, or the other bots offline or premium-only.
  `events.noResultsQueries` = what was typed when a search found nothing
  (last 15): a pattern there (links of one site, a language, age-gated
  songs, typos) is a search fix to propose; empty before that field shipped.
  `bus:play` rows (in `events.commands`, `events.refused`, these queries and
  `silentPlays`) are plays from the web player (a search pick, a pasted
  link) or a /play handed to another bot of the fleet; the bus kept no
  record of them before 2026-12-12. A `bus:play` + `noResults` pattern is
  the web player failing, not the member typing badly.
  `events.joinWaits` is about music asked for from outside a voice
  channel: the bot now waits 3 minutes for the member to join one instead
  of refusing. Each count is a request, not a member. `played` = they
  joined and the music went on; `joinedNotPlayed` = they joined, then the
  request was refused or failed (no results, or they left again first);
  `timedOut` = nobody joined in 3 minutes; `askedAgain` = they typed the
  command again while waiting and the newer request took over (not a
  failure: the newer one is counted on its own). `avgJoinS` = seconds
  joining took, over `played` and `joinedNotPlayed`. `timedOut` and
  `askedAgain` also show in `events.refused`, as `notInVoice` and
  `askedAgain` rows of /play and the other play commands, so once that bot
  is deployed `play` + `notInVoice` falls for this reason alone, not
  because people found voice first. The "Play in voice channel" message
  menu waits too but records no command, so it is in none of these. All
  zero until that bot is deployed.
  `events.songFetches` = how songs' audio was got (since 2026-12-29): `fast` is
  normal (~2 s); `remote` with `why.botCheck` is YouTube refusing the server.
  `events.songCuts` = songs that lost 5 s of sound or more while they played (since
  2026-12-31): `cut` of `songs`, in `servers`. Normal is 0. Above 1 % the bot has more
  songs than its main thread can encode (compare `loop=` in the hourly `[Memory]` log),
  or its voice connections drop (`voice_slow` and `voice_lost` events).
  `events.silentPlays` = play requests the bot accepted (/play, /playnow,
  /playnext, /play_spotify, /play_file, /radio, /ai) after which their
  server heard nothing: no song started, resumed or failed within 90 s
  while nothing was playing there. The member saw a confirmation, then
  silence, and usually typed again. `silent` of `accepted`, `servers`,
  `byCommand`, `examples` (time, command, last 5 digits of the server).
  Baseline 12-04..12-10: 11 of 45. A failed song is a track `error`, so this
  is a request that hung (voice never connected, an AI playlist whose
  songs never resolved): worth a look in the logs at those times. An
  `/ai playlist play:False` looks the same and is a false positive.
  `events.games` counts guess-the-song starts by where they came from
  (`command` = /guess start; `panel`, `again`, `stop` and `weekly` (the
  weekly Top 50 post) are buttons, which `events.commands` does not count)
  and the servers that played.
  `events.feedback` counts the one-tap questions by place: `session` = "How
  did it sound?" on the ended player (at most once a week per server),
  `checkin` = the day-3 check-in in new servers. `asked`, `answered`, 👍
  `up` / 👎 `down`, why a 👎 (`reasons`: sound, notFound, cutOut, feature,
  other) and `suggestions`. The answers' text is in the digest's
  `latestFeedback` (sources `session` and `checkin`).
  Invite clicks (`digest.current.clicks`, `channels`, `placements`) are
  requests to `/invite`, not people. Any request with a browser's user
  agent was counted, so programs that fetch every link of a page counted
  too: several website buttons (`site-*`) in the same second, and the bare
  link and the listings' links the same way (197 clicks in the week of
  2026-12-05, against a handful a day before). That inflates `placements`
  and the clicks and join rates of `channels` alike. The fix (commits
  02a2b97 and b149dcb, `isPersonsClick`) counts only requests a real
  browser makes, and a website button only when it was pressed on the
  site, once it is deployed. Nothing in the data says whether it is, and
  GA4's `add_bot_click` misses real presses too (consent refused, ad
  blockers), so a gap between the two proves nothing by itself; website
  clicks several times GA4's number are mostly programs. Then report GA4's
  number for the website, take a channel's clicks as an upper bound, and
  draw no conclusion about a button or a channel from its clicks or join
  rate. The number of joins is real either way. The channel or button a
  join is credited to is certain only where the click names the server it
  was for: the listings whose link brings people back to the site once
  the bot is added (discordlist.gg, the App Directory). Any other join
  takes the newest click no other join took from the half hour before it,
  or the minute after, and that click can be a program's.
  `returning` says whether servers come back, counted in visits: a visit is
  a run of songs people asked for with less than 8 hours from one to the
  next (an evening that crosses midnight UTC is one visit) and belongs to
  the week its first song is in. Only a request says someone is there: what
  autoplay plays by itself is no visit and keeps none going. Where requests
  never pause (around the clock, or a queue of several songs left looping:
  the history cannot tell them apart) a server counts one visit a day.
  `visitedThisWeek` and `visitedLastWeek` count servers with a visit in each
  week, `both` the ones in both, `firstSeen` the ones whose first visit in
  the history is this week's (the history holds 30 days, so 23 before this
  week), `cameBack` the ones that visited this week and have more than one
  visit in the history, and `visits` how many visits a server made this
  week (`1`, `2`, `3+`). `1` mixes new servers with older ones that came
  once this week: the servers that tried the bot and have not come back yet
  are `visitedThisWeek` minus `cameBack`. Three limits. A server whose
  requests never pause counts a visit a day, so it shows in `cameBack` and
  under `2` or `3+` without anyone having left. Coming back only to press
  "Keep playing", to start `/radio` from the song that is on or to play
  guess-the-song asks for no song, so it is no visit. And `visitedThisWeek`
  can be lower than `plays.current.guildsPlaying`, which also counts
  servers where only autoplay played.
- `STATE_DIR`: previous weeks' `summary-<week>.json` files, `artifact-url.txt`
  (the report page's link, if it exists) and this run's log.
- `WEEK`: the ISO week being reported (e.g. 2026-W48 = the last 7 full UTC days).

## 1. Gather

**Stale clone first.** `git fetch origin`. Nothing pulls the clone this task
runs in (it was 145 commits behind on 2026-12-21, so W51 started from an old
copy of this file): when `git rev-list --count HEAD..origin/music` is above 0,
follow `git show origin/music:scripts/weekly-report/PROMPT.md` instead and
build code in a worktree off `origin/music`, never in that clone.

Read `DATA_JSON`. Then collect, for the last 7 days and the 7 before:

- **GA4** (Composio, `GOOGLE_ANALYTICS_RUN_REPORT`, property `properties/566149987`):
  sessions and active users by `sessionDefaultChannelGroup` and by
  `sessionSource`; top `landingPage`s; `eventCount` by `eventName` (look for
  `add_bot_click`, `support_click`, `premium_click`, `vote_click`, `bot_added`,
  `first_play`); `country`. Internal (owner) traffic is filtered out by GA.
- **Microsoft Clarity** (MCP `microsoft-clarity`, project `zksruvm76b` =
  bypassmusicbot.com; the API only covers the last 3 days): sessions,
  dead clicks, rage clicks, quick backs, scroll depth, top pages, devices.
  Watch up to 5 recent session recordings if the tool allows, focusing on
  /, /install and /commands, and note what visitors did.
- **Search Console** (Composio; property `sc-domain:bypassmusicbot.com`, filter
  pages containing `bypassmusicbot.com`): clicks, impressions, CTR,
  position, top queries and pages. Skip with a note if not connected.
- **Bot lists**: `BOT_LISTING.md` lists sites with pending reviews. Fetch each
  listing URL (curl) and note any whose state changed (approved, rejected,
  404). You may sign in only as `~/.claude/tools/scheduled-agents/POLICY.md`
  section 1 allows (SSO with an owner account already signed in, never a
  password), to update a listing the owner already has (section 2).

- **First sessions**: pipe `~/.claude/tools/scheduled-agents/bypass/scripts/new-servers.js`
  (`-e SINCE_DAYS=7`, read-only, recipe in that folder's NOTES.md) for each new
  server's first commands and refusals, and `weekly-cohort.js` beside it for who
  came back by source, by songs in the first session and by nudge. Before
  "N servers did X then Y", list those servers' events one by one.

A source that fails is not a reason to stop: write "sin datos: <reason>" for
it and continue.

## 2. Analyse

Small numbers are expected (a handful of servers). Say so where it matters and
never present a single event as a trend. Compare with last week and with the
previous `summary-*.json` files.

Then propose **at most 5 improvements**, ordered by expected impact on getting
servers to add the bot and keep playing music. Each one:
- what to change (concrete: page, command, copy, listing, setting),
- the evidence from this week's data that points to it (quote the number),
- expected effect and effort (S/M/L),
- where it lives (file path in this repo, or the external site).

Check the repo before proposing code changes so you don't propose something
that already exists. Prefer fixes to things that broke or confused real
users over new features. Don't repeat last week's proposals unless the data
changed; list unresolved ones briefly under "Pendientes de semanas anteriores".

## 2b. Act on the top proposals (owner, 2026-12-09)

Read `~/.claude/tools/scheduled-agents/POLICY.md` and follow it. Then take
the 1-2 proposals with the best evidence that are reversible (revenue/Patreon,
installs, retention; POLICY section 3):
- **Listings, bot lists, site copy in external dashboards:** do it yourself
  (POLICY sections 1-2), verify it, record before → after in the report.
- **Code in this repo:** a push to `music` deploys through CI (since
  2026-12-11) and the daily task `Bypass-Mejora-Incremental` ships its own
  increments from `auto/bypass`: check `gh pr list` and its ledger lines
  (product `bypass`) first so you don't redo its work. This run never pushes
  `music`: work in a worktree off `origin/music`, add a test, run it, push
  `weekly/<WEEK>-<slug>`, open a PR with the evidence and name the PR in its
  backlog line so the daily run can review and ship it. Never touch box83.
- Log each change in `~/daily-care/revenue-ledger.jsonl` (product
  `music-bot`) and settle due entries from earlier weeks first.
Put what you did under "Hecho esta semana" in the page and the #growth message.

REQUIRED every week (POLICY section 3b):
- at least 1 revenue change, or a backlog idea with numbers when nothing qualifies;
- the `music-bot` lines of `~/daily-care/improvement-backlog.md` read first and updated;
- the one self-edit of this prompt (or why none), after judging the previous auto-edit.

## 3. Publish the page

Load the `artifact-design` skill, then write one HTML page: title
"Bypass semanal", a header line with the week and dates, then:
1. Resumen en 3 líneas (what happened, the one number that matters most, the
   top proposal).
2. Uso del bot (servers, active users, plays, commands, errors, joins/leaves)
   with deltas vs last week.
3. Sitio web (GA4 + Clarity + Search Console).
4. Embudo (invite clicks → joins → first song → still installed → came
   back: `returning`).
5. Propuestas de mejora (the list above) and "Mejoras incrementales" (POLICY
   section 3b: what shipped, the prompt edit and the verdict on the previous one,
   the next 3 backlog ideas with USD estimates).
6. Bot lists y otros canales.
7. Tendencia: a small table or chart from the `summary-*.json` history.
8. Fuentes y huecos de datos.

Save it as `STATE_DIR/report-<WEEK>.html`. Publish it to the link in
`STATE_DIR/artifact-url.txt` with the `Artifact` tool, or with
`mcp__claude-artifacts__*` (`get_artifact`, then `publish_version`). Headless
runs W48-W51 had neither: one ToolSearch, then write `"published": false` in
the summary and say so in the #growth message.

## 4. Notify

Post one short message to the staff #growth channel: read the webhook from
prod without printing it
(`ssh root@83.147.54.179 "grep '^GROWTH_DIGEST_WEBHOOK_URL=' /root/music-bot/.env | cut -d= -f2-"`)
and POST JSON `{"username":"Bypass report","content":"..."}` with: the week,
3 key numbers, the top proposal in one line, the line
`📈 Próxima: <top backlog idea> (~USD x/mes)`, and the report link. Keep it
under 900 characters. Never print the webhook URL.

## 5. Remember

Write `STATE_DIR/summary-<WEEK>.json` with the key numbers you reported and
the proposals (title + status "nueva"/"pendiente"), for next week.

## Limits

- Read-only everywhere except: the files in `STATE_DIR`, the Artifact page,
  the one Discord message, the ledger, and what step 2b allows (PR branches,
  listings/dashboards per POLICY, the shared backlog, one edit of this prompt
  per run per POLICY sections 3b and 6).
- Do not commit to `music` or `master`, deploy, restart anything, or change
  account settings, billing or permissions anywhere.
- Do not include user ids, usernames, emails or tokens in the page or message.
