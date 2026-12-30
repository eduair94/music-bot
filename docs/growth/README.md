# Growth kit

What was built on 2026-11-28 to measure and grow Bypass, what the owner has to switch on, and the plan for using it. Event details: [TRACKING_PLAN.md](TRACKING_PLAN.md).

## What's in the code

| Piece | Where | What it gives you |
|---|---|---|
| GA4 + Consent Mode v2 | `dashboard/src/components/analytics/` | Traffic, sources, funnel, key events. EEA/UK/CH get a consent banner. |
| Microsoft Clarity | same | Session replays, heatmaps, rage/dead clicks on landing and dashboard. |
| Click tracking | delegated listener, `data-track-*` | `add_bot_click`, `support_click`, `premium_click`, `vote_click`… with the button's location. |
| Invite attribution | `/invite?ref=<code>` + bot `services/growth/acquisition.ts` | Which source brought each server, server-side `bot_added` conversion in GA4. |
| AI-assistant attribution | `sourceRef()` in `shared/growth.ts` | A host-shaped `utm_source` maps like that referrer: ChatGPT tags every cited link `?utm_source=chatgpt.com`, credited `chatgpt` (was `chatgpt-com` before 2026-12-21). 2026-12-21: 8 of 17 joins in a day came from ChatGPT; GA4 channel "AI Assistant". The hero's step-1 sign links `ref=site-gate-step`. |
| Activation + churn | same | `first_play` and `bot_removed` per server and per source. |
| Usage | bot `services/usage/`, `/admin` → Usage | Daily/weekly/monthly active servers and users (listeners included), voice channels live and peak, hours listened. See TRACKING_PLAN → Usage. |
| Referral loop | `/invite` command | Each user's Invite button is a personal link (`ref=u-<id>`); a referred server that plays music gives the referrer 12 h of vote perks (max 5 a week). |
| Share nudge | bot, after a session of 5+ songs | One "vote / add to another server / feedback" card per server every 14 days. |
| Player invite button | bot player panel (`services/playerPanel.ts`) | "➕ Add to your server" link on every now-playing panel, `ref=bot-player`. Everyone in the voice channel sees it. Hidden on private (linked) bots. |
| Activation nudge | bot `services/growth/activation.ts` | Servers that joined 24-72 h ago and never played get ONE "ready when you are" card (how to start, Quick setup, help). Stored as `activationNudgeAt` in `guildacquisitions`; it worked when `firstPlayAt > activationNudgeAt`. GA event `activation_nudge`. |
| Return nudge | bot `services/growth/activation.ts` | Servers whose first song was 48-96 h ago, with no song, command or guess game after that first session (6 h), and not re-added since, get ONE "back for another round?" card: the last song asked for there, `/play`, `/radio`, `/guess start`, the guess clip. Stored as `returnNudgeAt` in `guildacquisitions`; it worked when `playhistory` has a song in that server after it. GA event `return_nudge`. Why: 0 of 10 new servers played on a second day (2026-12-07). |
| Station menu | bot `services/stationMenu.ts` | A menu of the 18 `/radio` stations on the welcome card, both nudges, and the replies of `/join`, `/247` and a bare `/radio` (from 12-30) when nothing plays: music starts in one pick, no song name to type. Recorded as `botevents` command `radio`, subcommand `menu:<welcome\|nudge\|return\|join\|247\|radio>` (with `refused` when the pick started nothing). Baseline before it (12-10 to 12-23): 3 of 19 nudged servers played afterwards. |
| Autoplay on for new servers | `shared/newServerDefaults.ts` | Settings stored from 2026-12-07 on start with autoplay on; older servers keep theirs (the boot migration wrote `false` where the key was missing). Watch the autoplay share of plays and second-day plays of new servers. |
| Feedback | footer + dashboard button, `/feedback` in Discord | Messages land in Mongo `feedbacks` and in a private staff channel. Optional "you can quote this" for testimonials. |
| NPS | dashboard, after 3 days of use | Score + reason; promoters are asked for a top.gg review. |
| Admin | `/admin` → Growth, Feedback | Clicks → joins → activated → retained per source; NPS; feedback inbox. |
| Testimonials | `/admin` → Feedback → *Feature on site* | Quotable feedback (the author ticked the box) appears in the home page's Trust section, message only, never the username. Nothing shows until you feature one. |
| Weekly digest | bot `services/growth/digest.ts` → `#📈・growth` | Every Monday 13:00 UTC: joins by source, first songs, removals, NPS, feedback, and what to look at. Manual run: `npx ts-node --transpile-only scripts/growthDigest.ts --dry-run`. |
| Command guides | `/commands/<name>` (16 pages, `data/commandDocs.ts`) | Search entry points for "discord bot play/lyrics/24/7 command"; CTA `ref=site-command`. |
| Comparison | `/compare` + home table (`data/comparison.ts`) | Bypass vs Jockie Music, Uzox, Green-bot; every claim sourced, checked 2026-11-28. Re-check every few months. CTA `ref=site-compare`. |
| Alternative pages | `/alternatives` + `/alternatives/<slug>` (`data/alternatives.ts`) | Search entry points for people replacing Rythm, Groovy, FredBoat, Hydra (shut down or dropped music) and comparing Jockie Music. Every claim about the other bot sourced (checked 2026-11-29); CTA `ref=site-alternative`. Re-check sources every few months. |
| SEO extras | root metadata, `/llms.txt` + `/llms-full.txt` (`src/lib/llms-txt.ts`) | Search Console / Bing verification tags; a factual summary for AI assistants linking the command guides and `/compare`, and the full reference (every command, manuals, plans, limits, languages, FAQ), both generated from the site's data at build time. |
| Outreach drafts | [OUTREACH.md](OUTREACH.md) | Reddit post, partner-server DM, review ask, each with its own `ref`. |

**Known cost:** gtag.js itself costs about 7 Lighthouse mobile performance points on `/` (blocking time +330 ms under Lighthouse's CPU throttle; CLS stays 0). The alternative is loading GA on the visitor's first interaction, which stops counting visitors who leave without clicking. Kept accurate counting for now.

## Switch it on (owner, ~10 minutes)

Already done on 2026-11-28: staff channels `#📮・feedback` and `#📈・growth` (support server → BOT LOGS, admins and developers only) with webhooks, `FEEDBACK_WEBHOOK_URL` and `GROWTH_DIGEST_WEBHOOK_URL` in box83's `.env`, `FEEDBACK_WEBHOOK_URL` and a generated `ANALYTICS_SALT` in `dashboard/.env` (backups `*.bak-growth-20261128T045219`). Steps 1-4 below are done too; what's left is listed under **Still yours**.

1. ~~**GA4 property.**~~ Done 2026-11-28: property *Bypass Music Bot* `566149987` (account *EduAir*, Uruguay time, USD), web stream *Bypass website* `16434301515`, Measurement ID **`G-9F80J59Y9Z`**. Live on box83: `NEXT_PUBLIC_GA_ID` in `.env`, `GA_MEASUREMENT_ID` in `dashboard/.env` (backups `*.bak-ga-*`), dashboard rebuilt.
   **Measurement Protocol:** done 2026-11-28. The data-collection consent was accepted on the owner's behalf (with their OK), API secret *bypass-server* created on the stream, stored as `GA_API_SECRET` in both `.env` files (backups `*.bak-gasecret-*`), bots and dashboard recreated. `bot_added` / `first_play` / `bot_removed` now reach GA4. To rotate: create a new secret on the stream, replace the value in both files, `docker compose --profile fleet up -d bot bot-2 bot-3 bot-4 dashboard`, then delete the old secret.
2. ~~**Clarity project.**~~ Done 2026-11-28: project *Bypass* (`bypassmusicbot.com`, sector Entertainment) in the same Clarity account as CheckLeaked/Shellix, project ID **`zksruvm76b`** as `NEXT_PUBLIC_CLARITY_ID` in `.env` (backup `*.bak-clarity-*`), dashboard rebuilt, ID verified in the live JS.
   **Still yours:** Clarity → *Bypass* → Settings → Setup → *Google Analytics integration* → sign in with Google and pick *Bypass Music Bot*. It asks for Google account consent, so it wasn't done for you.
3. ~~**Feedback channel.**~~ Done (see above). The channels are managed by `scripts/setupSupportServer.ts` (`ID.feedback`, `ID.growth`).
4. ~~**Search engines.**~~ Search Console: the **domain** property `bypassmusicbot.com` (verified by DNS; the site moved off `music-bot.checkleaked.com` on 2026-12-05), so no meta tag is needed and `NEXT_PUBLIC_GSC_VERIFICATION` stays empty. Sitemap `https://bypassmusicbot.com/sitemap.xml` submitted 2026-11-28 (status OK, 26 URLs), resubmitted 2026-11-30 (34 URLs, **0 indexed**). URL Inspection on 2026-11-30: Google last crawled the home page on 2026-07-18 and got a 5xx; the rest were *Discovered/Crawled - currently not indexed*. Indexing was requested by hand (Inspect URL → *Request indexing*, about 10 a day) for the home page, `/commands`, `/install`, `/compare`, `/alternatives` and the main alternative pages. The domain property also shows one *Security issue: Deceptive pages* with no sample URLs; Safe Browsing reports every checked subdomain clean, music-bot included. Bing and other IndexNow engines: `node scripts/indexnow.mjs [path-prefix]` after a deploy that adds or changes pages (key file `dashboard/public/05ca3d8ae44bbe2e7183e7359f2d8141.txt`). Bing (optional): Bing Webmaster Tools → *Import from Google Search Console* verifies the site without a tag.
5. **Env on box83** (never commit these):
   - `/root/music-bot/.env` (read by the bots *and* by compose as dashboard build args):
     ```
     NEXT_PUBLIC_GA_ID=G-XXXXXXX
     NEXT_PUBLIC_CLARITY_ID=xxxxxxxxxx
     GA_API_SECRET=…            # bots send bot_added / first_play / bot_removed
     FEEDBACK_WEBHOOK_URL=…     # /feedback in Discord
     NEXT_PUBLIC_GSC_VERIFICATION=…    # optional
     NEXT_PUBLIC_BING_VERIFICATION=…   # optional
     ```
   - `/root/music-bot/dashboard/.env`: `FEEDBACK_WEBHOOK_URL=…`, `ANALYTICS_SALT=<long random string>` (hashes Discord ids before GA/Clarity see them), `GA_API_SECRET=…` (only so /admin → Growth can show "server events: configured").
6. **Deploy** (the `NEXT_PUBLIC_*` values are baked at build time, so the dashboard must be rebuilt):
   `COMPOSE_BAKE=false docker compose --profile fleet up -d --build bot bot-2 bot-3 bot-4 dashboard`
7. **GA4 admin** (see TRACKING_PLAN → GA4 configuration). Done 2026-11-28: the 13 custom definitions (10 event dimensions, `logged_in` user dimension, `score` and `days_installed` metrics), *Internal Traffic* filter **Active**, event and user data retention 14 months, channel group *Bypass channels* (*Bot lists*, *Discord*, then the 19 defaults), Search Console link (`checkleaked.com` → *Bypass website*). Still yours:
   - **Key events:** GA only lets you star an event after it has arrived (Admin → Data display → Events → *Recent events*, 24-48 h after the first hit). Star `add_bot_click`, `bot_added`, `first_play`, `feedback_submit`.
   - **Use the channel group in reports:** pick *Bypass channels* as the channel dimension in Explorations, or set it as the primary group (Admin → Channel groups) once it has a few weeks of data.
8. **Point bot lists at tracked links.** In each listing's "invite URL" field:

   | Site | Invite URL |
   |---|---|
   | top.gg | `https://bypassmusicbot.com/invite?ref=topgg` |
   | discordbotlist.com | `…/invite?ref=discordbotlist` |
   | discord.bots.gg | `…/invite?ref=discordbotsgg` |
   | botlist.me | `…/invite?ref=botlistme` |
   | voidbots.net | `…/invite?ref=voidbots` |
   | discordlist.gg | `…/invite?ref=discordlistgg` |
   | discord.place | `…/invite?ref=discordplace` |
   | radarcord.net | `…/invite?ref=radarcord` |
   | discord.me | `…/invite?ref=discordme` |
   | GitHub README "Add to Discord" | `…/invite?ref=github` |

   Without this, joins from bot lists show up as `direct`.

## Check it works (after deploy)

- Open the site in a private window → GA4 *Realtime* shows you; Clarity shows a live session within ~2 minutes.
- Click "Add to Discord" on the hero → GA4 Realtime event `add_bot_click` with `location=hero`. Redis: `LRANGE growth:invite_clicks 0 0` shows the click.
  Use a browser and press the button: `/invite` logs a click only when the request comes from a browser (it carries `Sec-Fetch-Site`), and a website button (`?ref=site-…`) only when it was pressed on the site. A button's link opened from the address bar, curl or a link checker is not a click, by design: programs that fetch every link of a page used to fill the funnel with them (`isPersonsClick` in `dashboard/src/lib/invite-click.ts`). Since 2026-12-13 every click also stores `siteJs` (the browser sent the first-touch cookie, so it had run the site) and `router` (a client-side navigation, `RSC: 1`): website-button clicks still arrive ~25 a day from browsers that GA4 and Clarity never see and that never join. Read them with `scheduled-agents/bypass/scripts/invite-click-signals.js`; if the claimed (converted) clicks all have `siteJs` or `router`, require one of them for `?ref=site-…`.
- Add the bot to a test server within 30 minutes → `/admin` → Growth shows the join under `site-hero`; GA4 Realtime shows `bot_added`.
- From a VPN in Germany: the consent banner appears; Reject keeps `_ga`/`_clck` cookies off.
- `/feedback` in Discord and "Send feedback" on the site → message in `#feedback` and in `/admin` → Feedback.

## Plan: how to use this to grow

Real starting point (Nov 2026): 25 servers, ~13 active users a month. At this size, every server is worth a look, and the order of work is: make installs convert into active servers, then pour more traffic in.

**Week 1-2: measure the leak.**
- `/admin` → Growth: what share of new servers reach `first_play`, and how fast? If under ~60% within 24 h, the welcome card / first command is the problem: watch Clarity replays of `/install` and the dashboard first visit, and read every `/feedback`.
- GA4: compare `add_bot_click` ÷ landing sessions per source, and `bot_added` ÷ `add_bot_click` (people who open Discord's screen but don't finish usually balk at permissions; `/install#permissions` already explains each one).

**Ongoing: feed the loops that already exist.**
- **Bot lists are the main channel for Discord bots**, and top.gg ranks by votes. Votes come from the share nudge, the upsell, vote perks and now referral perks. Watch `vote_click` and top.gg vote counts.
- **Reviews:** NPS promoters get a top.gg review prompt. Reviews are what a bot-list visitor reads before clicking Add.
- **Testimonials:** feedback marked "you can quote this" is the first real social proof the site can show (the landing has none, by rule). Feature it from `/admin` → Feedback; it appears in the Trust section within about 1.5 minutes. Add an attribution ("runs a 300-member gaming server") only after asking the person.
- **Referrals:** `/admin` → Growth → top referrers. If someone brings several servers, thank them in the support server.

**Milestones to plan for.**
- **75 servers:** Discord app verification opens, which unlocks the App Directory (set its install link to `/invite?ref=app-directory`).
- **100 servers:** bot-list "trending/new" sections and Discord's 100-server intent checks; apply for verification early.

**Channels worth testing (one at a time, each with its own `ref`/UTM so the Growth panel can judge it):**
- Reddit (r/discordapp, r/Discord_Bots, music-community subs): one honest "I built a hi-fi bot with a live web dashboard" post, not ads. `utm_source=reddit&utm_medium=social`.
- Partner servers: offer Premium to mid-size music/gaming communities in exchange for using Bypass as their music bot (`ref=partner-<name>`).
- Search: the 16 command guides and `/compare` are live. When the i18n branch merges, move them under `app/[locale]/`. Watch Search Console → Pages for indexing and → Performance for which guides get impressions; write more guides for commands that people search for.
