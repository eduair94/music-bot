# Live stats and a changelog that never goes quiet

Approved by the owner on 2026-12-29. Goal: anyone who opens the Discord server or the site sees that
Bypass is used and improved every day.

## What it does

- **Bypass Live**: a category at the top of the official server with four voice channels nobody can
  stay in (the bot sends out whoever enters), whose names are the numbers: servers, members reached, hours played, songs played. Read every 10 minutes from
  `/api/public/stats` (Discord allows two renames per channel in 10 minutes), so Discord and the site agree.
  A number that is missing or zero leaves the name as it was. "Members reached" is not "users".
- **Improvements list**: `dashboard/src/data/updates.ts`, one plain-English line per improvement people can
  notice. It lives under `dashboard/`, so a new line never restarts the bots.
- **Web**: `/changelog` shows releases (`shared/changelog.ts`) and improvements by day, newest first.
- **Discord**: the bot reads `/api/public/updates` and posts new lines in #changelog within about 10
  minutes, without a ping and without publishing to servers that follow the channel. Releases keep both.
- **Every task**: `scripts/check-changelog.mjs` runs first in the deploy workflow. A `feat`, `fix` or
  `perf` commit that touches the product needs a line, or `Changelog: none` in its message.

## Approaches

1. A list on the site that the bot reads (chosen): no restart, one source for web and Discord.
2. Raw commits: too technical, and #github already shows them.
3. The release file in `shared/`: every line would restart the four bots and cut music.

## Traps

- Releases were judged "already posted" by the last 50 messages of #changelog. Daily lines would push old
  releases out of that window and post them again with a ping: what was posted is now kept in Redis too,
  and a release older than 14 days is never posted.
- Improvements more than 3 days old are not posted, so the first run and a lost Redis post three days at most.
- With onboarding on, a channel left out of the default list is hidden from new members, and Discord only accepts channels @everyone can
  enter there. That is why Connect is allowed on the counters.
