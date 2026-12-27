# A support server that feels alive

Date: 2026-12-27. Status: the owner asked for it and left the how to the builder ("AI, whatever it takes, do your best").

## Why

Bypass is in 134 servers with 366 people a month using it, and its own server has about five members. #general holds
only Discord's "X joined" lines; no person has written there. Nothing happens on arrival and nothing is gained by joining.

## Goals / non-goals / anti-goals

- Arrivals have their own channel and a drawn card each; #general is for people.
- Joining is worth something in every server the person uses Bypass in ("crew").
- Something new to look at without anyone posting: videos, live numbers, a daily music poll, AI answers, music on entry.
- People who add the bot are invited to join, without unsolicited DMs.
- Non-goal: more moderation, more roles to pick, privileged intents (the primary has none; everything works without).
- Anti-goal: a wall of bot posts, or activity that pretends to be people. The daily poll removes itself when nobody answered;
  AI answers say they are AI; public numbers are fleet totals, never a person or a server.

## Approaches

1. **Services inside the bot, layout in `scripts/setupSupportServer.ts` (picked).** Same split as today; ships through CI.
2. Third-party bots (MEE6 and the like) for welcomes and YouTube: quick, but a music bot's own server run by other bots, no crew perks.
3. The GuildMembers intent for joins: needs Discord's review. Discord's own join message, read over REST, says the same.

## Design (`services/hq/`)

- `arrivals.ts`: the system channel is #arrivals. Every 20 s it reads the join messages left there, posts the card, then
  removes Discord's line. An unprocessed line is the queue, so a restart loses nothing.
- `crew.ts`: crew = member of the server. `crewmembers` keeps number and dates; `listenerprofiles.crewSince` carries it to every bot.
  Perks: crew edition of the `/user profile` card, +20% listening XP (daily cap too), 60 XP once, one 24 h pass
  (24/7 and studio quality, stored like a vote perk), a role by listener level. Leaving ends card and XP (checked in small batches).
- `videos.ts`: the channel's public feed every 10 min; what #videos does not show yet is posted and published.
- `stats.ts` + `cards.ts`: one message in #stats, redrawn hourly.
- `daily.ts`: one poll a day in #general, written by Claude, with a fixed list as the fallback.
- `ask.ts`: #ask-bypass and a first answer in #help. Questions arrive through a form, because the bot cannot read messages.
  10 a day per person, 200 a day in total; links outside our own sites are removed from answers.
- `lounge.ts`: someone enters Music Lounge and nothing plays: a genre station starts.
- Invitation: line and button in the bot's welcome, `/invite/added` (now also reached from the site's own button), `/user profile`.
