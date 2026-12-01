# OAuth redirect attribution (bot lists that require a raw Discord invite)

Date: 2026-11-29. Status: approved by owner in chat.

## Why

discordlist.gg (and other lists, the Discord App Directory) reject any invite
link that is not `discord.com/...`, so `/invite?ref=<code>` cannot be used and
every server they send counts as "direct". We want those joins attributed.

## Goals / non-goals

- Goal: joins coming from a listing's raw Discord link get that listing's ref.
- Goal: after adding the bot, the person lands on a "Bypass is in your server" page (onboarding).
- Non-goal: changing the site's own `/invite` redirect (it keeps its click-time attribution).
- Anti-goal: anything that lets someone forge a referral (`u-<id>`) attribution, which pays vote rewards.

## Approaches considered

1. **OAuth `redirect_uri` + `state` (picked).** The listing link adds
   `response_type=code&redirect_uri=<site>/invite/added&state=<ref>`. Discord
   sends the person back with `guild_id` and `state`, so the attribution is an
   exact guild match, not a time guess.
2. Time match on Referer from discordlist.gg visits: no click is ever logged
   (they never reach our site before Discord), so nothing to match.
3. Ask lists to allow our link: not under our control.

## Design

- Listing link: `https://discord.com/oauth2/authorize?client_id=<id>&permissions=<p>&scope=bot+applications.commands&integration_type=0&response_type=code&redirect_uri=<site>/invite/added&state=<ref>`.
  The redirect URI must be registered in the Discord Developer Portal (OAuth2 → Redirects); the API cannot set it.
- `/invite/added` (dashboard, dynamic): when `guild_id` is a snowflake and
  `state` is an allowed listing ref (a known REF_LABELS code, not `direct`,
  not a `site-*` placement, not a `u-*` referral), it stores an InviteClick
  like `/invite` does, plus `guildId`. Same bot-UA filter. Then it renders a
  short "added" page (next steps: join voice, `/play`). `error=access_denied`
  renders a "not added" page with a retry link. The OAuth `code` is ignored
  (never exchanged).
- Attribution (`pickAttribution`): a click carrying `guildId` only matches the
  join of that guild, and an exact match wins over time-matched clicks.
- Bot (`onGuildJoin`): the redirect arrives after GuildCreate, so a fresh join
  waits until ~15 s after `joinedTimestamp` before reading clicks. Late
  attribution (restart backfill) does not wait.

## Left to the builder

Page copy/layout (landing design system), helper names, test shape.
