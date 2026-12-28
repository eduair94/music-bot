# Tracking plan

Tools: **GA4** (funnel, sources, conversions), **Microsoft Clarity** (session replays, heatmaps, rage/dead clicks), **own data** (Mongo `guildacquisitions`, `feedbacks`; Redis invite clicks), shown in `/admin` → Growth and Feedback.

Last updated: 2026-11-29.

## The funnel and what answers each question

| Stage | Question | Measured by |
|---|---|---|
| Visit | Where do visitors come from? | GA4 session source/medium, `bp_ft` first-touch cookie |
| Intent | Which page/button makes people click "Add to Discord"? | `add_bot_click` {location, ref} |
| Install | Which source actually brings servers? | `bot_added` (server-side, attributed to the click's GA session), `guildacquisitions.ref` |
| Activation | Do new servers play music? How fast? | `first_play` {hours_to_first_play}, `guildacquisitions.firstPlayAt` |
| Retention | Which sources bring servers that stay? | `bot_removed` {days_installed}, `guildacquisitions.leftAt` |
| Referral | Do users spread it? | `/invite` referral links (`ref=u-<id>`), share nudge (`ref=bot-share`) |
| Satisfaction | Would they recommend it? What's broken? | NPS (`nps_submit`), `feedback_submit`, `/feedback`, Clarity rage clicks |
| Revenue | Who goes to Premium? | `premium_click`; Patreon webhook (existing) |

## Events

Names are lowercase snake_case. Params never carry PII (no usernames, emails, raw Discord ids; logged-in users get a salted 16-hex hash as GA `user_id`).

### Browser (gtag + Clarity, via `dashboard/src/lib/analytics/track.ts` and the delegated click listener)

| Event | Params | Trigger |
|---|---|---|
| `page_view` | `page_group` (landing/dashboard/auth) | Automatic (GA4 enhanced measurement, incl. client-side navigation) |
| `add_bot_click` | `location`, `ref` | Any link to `/invite` or Discord's OAuth authorize URL. **Key event.** |
| `support_click` | `location` | Links to `/support` or discord.gg |
| `premium_click` | `location` | Links to Patreon |
| `vote_click` | `location`, `site` | Links to top.gg / discordbotlist.com, and to write a review on Trustpilot |
| `github_click` | `location` | Links to GitHub |
| `login_start` | `location` | "Log in with Discord" |
| `feedback_open` / `feedback_submit` | `kind`, `source` | Feedback dialog. `feedback_submit` is a **key event**. |
| `nps_shown` / `nps_submit` / `nps_dismiss` | `score` | Dashboard NPS card (3+ days of use, every 90 days) |
| `review_prompt_click` | — | Promoter (9-10) clicks "review on top.gg" |
| `consent_choice` | `choice` | Consent banner accept (EEA/UK/CH only) |
| `assistant_open` | `location` (site/dashboard) | Site assistant bubble opened |
| `assistant_message_sent` | `location`, `mode` (floating/page) | Message sent to the assistant (never its text) |
| `assistant_action` | `tool`, `ok` | A tool the assistant ran finished |
| `assistant_navigate` | `path` | The assistant opened a page |
| `assistant_confirm` | `result` (confirmed/cancelled) | Confirm card answered |
| `setup_start` | `preset` (the recommended one), `surface` (web) | Quick-setup wizard (`/servers/<id>/setup`) opened by a member who can apply it |
| `setup_apply` | `preset`, `surface` (web) | Quick setup applied from the wizard (also when nothing needed changing) |
| `setup_undo` | `preset` (the one undone), `surface` (web) | Quick setup undone from the wizard |
| `tour_start` | `page` (servers/fleet/player/permissions/settings/activity) | Guided tour started: on its own on a first visit to the page (once per browser), or from the top bar's "?" ("Tour this page") |
| `tour_complete` | `page` | Tour finished: "Done" or "Ask the assistant" on its last step |
| `tour_skip` | `page` | Tour ended early: Esc, the close button, "Skip tour", a click outside it, or leaving the page |
| `checklist_action` | `step` (setup/firstSong/tour/fleet/hide) | Getting-started checklist on a server's Fleet page: a step's button pressed (open quick setup, copy /play, start the tour, add a bot), or the card (or the members' /play hint) hidden |

`location` = nearest `data-track-location`, else the section id / landmark, else the path.

### Server-side (GA4 Measurement Protocol, sent by the bot — `shared/gaMeasurement.ts`)

| Event | Params | Trigger |
|---|---|---|
| `bot_added` | `source`, `campaign`, `member_bucket` | Primary bot joins a server. Uses the invite click's `_ga` client id + session id, so GA credits the visitor's original source. **Key event (the real conversion).** |
| `first_play` | `source`, `hours_to_first_play` | First track ever played in that server. **Key event (activation).** |
| `activation_nudge` | `source` | The "ready when you are" reminder was posted in a server quiet 24-72 h after joining (`services/growth/activation.ts`). |
| `bot_removed` | `source`, `days_installed` | Bot removed from a server |

Joins with no matching click (bot-list buttons that skip our site, Discord's "Add App", shared raw links) arrive as `source=direct` with a pseudo client id per server.

## Usage: who actually uses Bypass

Since 2026-11-28 every Bypass instance runs a usage tracker (`services/usage/tracker.ts`, keys and math in `shared/usage.ts`). Private (linked) bots are not counted.

| Number | Definition |
|---|---|
| Active server | Played music or ran a command that UTC day |
| Active user | Ran a command, requested a song, or sat in a voice channel while Bypass played there; each person once |
| Listener | A person (not a bot) in a voice channel while Bypass was playing there, sampled every minute |
| Voice channels live | Channels Bypass is playing in right now (paused or idle 24/7 channels don't count) |
| Peak voice channels / listeners | Most at the same minute, summed across the fleet (all instances sample at :05 of each minute) |
| Listening minutes | Each sampled minute adds the listeners in playing channels |
| Weekly / monthly actives | Distinct servers / users over the last 7 / 30 UTC days |

- **Where:** live in Redis (`usage:*`, user ids hashed, day keys kept 40 days); one row per day in Mongo `metricssnapshots` (the primary rolls yesterday and today in hourly). Days before 2026-11-28 were rebuilt once from `botevents` (`usageSource: "events"`: commands and song requests, no listeners).
- **Where to read it:** `/admin` → Usage (live, today, 7d, 30d, daily chart, record, hours listened); the Monday digest's *Usage* field; public: home hero (one voice figure once it reaches 20, `VOICE_PROMO_MIN` in `dashboard/src/lib/public-stats-shape.ts`: live voice channels, else people listening now, else the record channels, else the record listeners; hours listened from 100 h), `/status`, `/api/public/stats` (+ `?format=shields&metric=voice` badge).
- `metricssnapshots.activeGuilds` changed meaning that day: before, servers playing at the instant of a 6-hourly sample (always 0); now the day's active servers.
- Not in GA4: usage is bot-side and per server/person, GA4 stays the website + install funnel (`bot_added`, `first_play`).

## Invite attribution

Every "Add to Discord" link goes through `https://bypassmusicbot.com/invite?ref=<code>`. The route logs the click (ref, UTMs, GA ids, country) to Redis and redirects to Discord. When the bot joins within 30 minutes of a click, that click is the source (`shared/growth.ts` → `pickAttribution`). At our volume the time match is reliable.

Ref codes (one spelling per source; full list with labels in `REF_LABELS`):

| Where the link lives | Code |
|---|---|
| Website buttons | `site-header`, `site-hero`, `site-pricing`, `site-install`, `site-footer`, `site-cta`, `site-status` |
| Bot | `bot-invite` / `u-<discord id>` (personal referral link from `/invite`), `bot-help`, `bot-welcome`, `bot-share` |
| Bot lists | `topgg`, `discordbotlist`, `discordbotsgg`, `botlistme`, `voidbots`, `discordlistgg`, `discordplace`, `radarcord` |
| Other | `app-directory`, `github`, `support`, `patreon`, `llms` |

New campaigns: use `?ref=<code>` for invite links and standard UTMs for site links (`utm_source` = who sent it, `utm_medium` = kind of deal: `newsletter`, `creator`, `community`, `social`; lowercase, hyphens).

Links the bot posts to the website carry `utm_source=discord&utm_medium=bot&utm_campaign=<surface>` (`help`, `welcome`, `invite`, `fleet`, `library`).

## GA4 configuration (Admin)

- **Key events:** `add_bot_click`, `bot_added`, `first_play`, `feedback_submit`.
- **Custom definitions → event-scoped dimensions:** `location`, `ref`, `source`, `campaign`, `member_bucket`, `hours_to_first_play`, `kind`, `site`, `page_group`, `choice`. **Metrics:** `score` (standard), `days_installed` (standard). **User-scoped dimension:** `logged_in`.
- **Internal traffic:** the owner's browser sends `traffic_type=internal` (set when the owner opens the dashboard). Admin → Data collection → Data filters → *Internal Traffic* → switch from Testing to **Active**.
- **Data retention:** Admin → Data retention → 14 months.
- **Channel group** *Bypass channels* (created 2026-11-28; order: Bot lists, Discord, then the 19 defaults):
  - *Bot lists*: source partially matches regex `top\.?gg|discordbotlist|discord\.?bots\.?gg|botlist\.?me|voidbots|discordlist|discord\.?place|radarcord`
  - *Discord*: source contains `discord` (incl. `discord.com`, `discord.gg`, our `utm_source=discord`). Must sit below *Bot lists*, whose sources also contain "discord".
  - No *AI assistants* channel: GA4's default group already has *AI Assistant*.
  - No *Referral program* channel: `u-<id>` travels as the `ref` / `source` **event parameter**, not as the session's source, so a channel rule never sees it. Read referrals from the *Invite ref* / *Acquisition source* dimensions or `/admin` → Growth.
- **Links:** Search Console linked 2026-11-28 (domain property `checkleaked.com` → web stream *Bypass website*). Clarity → GA (Clarity → Settings → Setup → Google Analytics integration) still needs the owner's Google consent.

## Clarity configuration

- Project *Bypass*, ID `zksruvm76b`, site `bypassmusicbot.com`, in the same Clarity account as the CheckLeaked and Shellix projects.
- Masking: **Balanced** (default). Form fields are masked; the dashboard also masks the logged-in user's name/avatar with `data-clarity-mask`.
- Custom tags available for filtering: `page_group`, `internal`, `<event>_location`.
- Exclude internal traffic in filters with `internal = 1`.
- Review recordings with the `clarity-session-review` skill (question first: "why do visitors on /install not click Add?").

## Privacy

Disclosed in `/privacy#cookies`. EEA/UK/CH visitors get a consent banner (Reject as easy as Accept); until they accept, GA runs cookieless (Consent Mode v2) and Clarity sets no cookies. Owner pages (`/admin`, `/insights`) load no analytics.
