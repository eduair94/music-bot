# Artist release alerts — design

Date: 2026-11-27 · Status: draft for owner approval

## Intent

Let people follow Spotify artists and hear about new music (albums, singles/EPs, optionally
features) the moment it lands, without leaving Discord or the dashboard. Two audiences:

- **A listener** follows artists for themselves and gets a DM and/or a browser notification.
- **A server** keeps a shared "new music" feed: people allowed to manage server settings pick a
  channel and a list of artists; the bot posts there when it has permission to.

Everything is reachable from a slash command and from the web dashboard, and both stay in sync
(same Mongo documents). "As user friendly as possible" drives the details: artist autocomplete,
one-click follow from the now-playing panel and from release posts, no back-catalog spam on the
first follow, clear status when DMs are closed or the bot lacks channel permissions, a "send test"
button, and an inbox on the web so nothing is lost if a DM bounces.

## Goals

1. `/releases follow artist:<autocomplete>` and a dashboard search box add a personal follow in
   one step; the reply shows the artist and their latest release so the user sees it worked.
2. New releases by followed artists reach followers within ~30 minutes of appearing on Spotify
   (longer only if follows outgrow the API call budget, see watcher),
   by DM (default on) and web push (opt-in per browser).
3. A server feed: channel + optional role ping + artist list, managed from `/releasefeed …`
   or the guild's **Releases** tab on the dashboard. Posts only when the bot can send there.
4. Release posts carry actions: **Play** (queues the release in the clicker's voice channel
   through the normal play pipeline and permission rules), **Open on Spotify**, **Follow**
   (lets any reader follow that artist personally — the feed recruits followers), and in DMs
   **Mute this artist**.
5. Dashboard `/releases` page: search + follow, following grid with each artist's latest
   release, per-follow filters, notification settings (DM, browser push), and an inbox of
   releases delivered in the last 90 days.
6. Works with the fleet: exactly one notification per recipient regardless of instance count.

## Non-goals

- Tracking playlists, podcasts, follower counts or popularity (the API's `/tracking` already
  does popularity; not wanted here).
- Email/SMS/mobile-app push.
- Notifying about a followed artist's entire back catalog on first follow.
- Importing a user's actual Spotify "following" list (needs Spotify OAuth; not in scope).

## Anti-goals (failure even if it "works")

- Duplicate notifications (fleet ×4, restarts, collabs between two followed artists).
- Spamming old releases (re-sorted catalog, regional re-releases, first poll after follow).
- Silently failing: a closed DM or missing channel permission must be visible to the user /
  managers, not just logged.
- Hammering the trustpilot Spotify API (it serves other products).
- Pinging @everyone or any role the configurer did not explicitly choose.

## Constraints and facts found

- **API** = `https://trustpilot.digitalshopuy.com/spotify-data` (documented in
  `trustpilot/swagger/swagger-spotify-data.yaml`), already used keyless by `services/spotify.ts`.
  - `GET /search?q=&type=artists&limit=` → `artists.items[].data` with `profile.name`, `uri`,
    `visuals.avatarImage.sources`, `onPlatformReputationTrait.verification.isVerified`. ~1.4 s.
  - `GET /artist_discography_overview?id=` → `{albums,singles,compilations,all}.totalCount`
    only. ~0.5 s, ~300 bytes. **Cheap change detector.**
  - `GET /artist_albums?id=&limit=` and `/artist_singles?id=&limit=` → newest first, each
    release with `id`, `name`, `type` (ALBUM/SINGLE/EP/COMPILATION), `date.isoString`
    (+`precision`), `coverArt.sources` (64/300/640), `sharingInfo.shareUrl`, `tracks.totalCount`.
    Response shape differs slightly (`data.artist` vs `data.artistUnion`): parse both.
  - `GET /artist_appears_on?id=` → up to 50 releases, **no dates, order not guaranteed**; each
    has `artists.items` (primary artists). Not paginated. Dates come from
    `GET /albums?ids=` (≤50 Web API album objects with `release_date`,
    `release_date_precision`, `album_type`, `total_tracks`), fetched only for unseen ids.
  - `GET /artist_overview?id=&slim=1` → profile, avatar, stats and `preRelease` (upcoming /
    pre-save release; `null` for every artist probed on 2026-11-27, shape unverified).
  - No new-release webhook exists. `/webhooks` covers playlists only; `/tracking` diffs
    popularity/followers. ⇒ the bot polls.
  - **Responses are cached** (swagger "Caching and freshness"): catalog objects up to 24 h,
    artist overviews 1 h; verified `x-cache: HIT` on repeat calls of
    `artist_discography_overview` and `artist_albums`. `cache=false` forces a fresh upstream
    fetch and refreshes the cached copy (a URL refreshes at most once per 10 s). Without it a
    release could surface a day late. The bot calls keyless; the documented per-key rate limits
    don't name a keyless budget, so the bot sets its own.
- **Fleet**: `utils/instance.ts` `isPrimary`. Only the primary registers commands; the release
  watcher and all deliveries run only on the primary.
- **Dashboard ↔ bot**: dashboard writes Mongo directly (collections pattern) and asks the bot to
  act through `BotCommand` documents (5-minute TTL), polled by `services/dashboardSync.ts`.
  Prod dashboard shares the bot's Mongo and Redis.
- **i18n**: every bot string is a key in `locales/en.json`; a missing key corrupts the catalog
  in memory. New keys get translated to the other 27 locales with
  `node scripts/translateLocales.mjs <locale>`.
- **Permissions**: `shared/permissions.ts` groups; dashboard writes go through `requireGroup`.
- **Design**: dashboard pages follow `DESIGN.md` ("Clash Finder" festival-bill world: stock/ink
  palette, Anybody display type, printed set-blocks). Landing/admin keep the old look.
- **Working tree**: the main checkout carries another session's uncommitted fleet work; build in
  a sibling worktree (see memory "parallel agents on this repo").

## Approaches considered

1. **Bot-side release watcher (chosen).** Primary bot polls the API, diffs against stored
   release ids, delivers DM / channel / web push itself. Dashboard only edits Mongo. One repo,
   one deploy, reuses the collections + BotCommand patterns.
2. **Watcher inside the trustpilot API** (`new_release` tracking type + webhook to the bot).
   Would serve other API customers, but two repos and two deploys, trustpilot deploys are
   delicate (committed `dist`, dirty checkout), and the bot still needs the notifier.
3. **Dashboard cron.** Next.js has no reliable background worker and DMs need the bot. Rejected.

Owner picked the two-kind follow model (personal + server feed) over personal-only.

## Design

### Data (Mongo; schemas duplicated in `models/` and `dashboard/src/lib/models/` as usual)

- **`ArtistFollow`** — one per follower per artist.
  `{ ownerType: "user"|"guild", ownerId, artistId, artistName, artistImage?, filters:
  { albums: true, singles: true, compilations: false, features: false }, muted: false,
  createdBy, createdAt }`. Unique `(ownerType, ownerId, artistId)`; index `(artistId)`.
- **`TrackedArtist`** — one per artist with ≥1 follow (upserted on follow, deleted by the
  watcher when no follows remain).
  `{ artistId, name, image?, counts: {albums, singles, compilations}, knownReleaseIds: string[]
  (newest ≤300), knownFeatureIds: string[] (≤100), latest?: ReleaseSummary, lastCheckedAt,
  nextCheckAt, lastFullCheckAt, failures }`. Index `(nextCheckAt)`.
- **`Release`** — one per detected release (idempotency + inbox source).
  `{ releaseId, artistIds[], artistNames[], name, type, date, datePrecision, cover,
  url, trackCount, kind: "release"|"feature"|"prerelease", detectedAt }`. Unique `(releaseId,
  kind)`. TTL 180 days.
- **`ReleaseDelivery`** — one per (release, recipient). Unique `(releaseId, kind, target)` where
  target = `user:<id>` or `channel:<id>`. `{ channels: { dm?: "sent"|"failed", push?: n,
  channel?: "sent"|"failed" }, error?, createdAt }`. TTL 90 days. **The dedupe gate**: insert
  first, deliver only if the insert succeeded. Also feeds the web inbox.
- **`ReleaseFeed`** — one per guild. `{ guildId, channelId?, roleId?, enabled, configuredBy,
  lastError?: { code: "missing_access"|"missing_send"|"channel_gone"|"bot_not_in_guild", at },
  lastPostAt? }`. Server follows themselves are `ArtistFollow{ownerType:"guild"}`.
- **`ReleasePrefs`** — one per user. `{ userId, dm: true, push: false, dmBlockedAt?,
  digestThreshold: 4 }`.
- **`PushSubscription`** — `{ userId, endpoint (unique), keys: {p256dh, auth}, userAgent,
  createdAt, lastSuccessAt?, failures }`.

Limits (constants in `shared/releases.ts`): 100 personal follows per user, 50 artists per server
feed. Not premium-gated.

### Shared pure logic (`shared/releases.ts`, imported by both builds, unit-tested)

- Parse search / discography / albums / singles / appears_on payloads into `ArtistSummary` and
  `ReleaseSummary` (`{id, name, type, date, precision, cover{small,medium,large}, url,
  trackCount, artists[]}`), tolerant of `data.artist` vs `data.artistUnion`.
- `countsChanged(prev, next)`.
- `newReleases(known, fetched, now)`: ids not in `known`, **and** release date within the last
  21 days (or date unknown/`YEAR` precision in the current year), so catalog re-sorts and old
  regional additions are absorbed silently into `known`.
- `filterAllows(filters, release)`: ALBUM→albums, SINGLE/EP→singles, COMPILATION→compilations,
  feature→features.
- Limits, ids validation (`/^[0-9A-Za-z]{22}$/`), Spotify URL/URI → artist id parsing (so users
  can paste `open.spotify.com/artist/…`).

### Release watcher (`services/releases/watcher.ts`, primary only, started in `structs/Bot.ts`)

- **Fresh-call budget**: a token bucket, default `RELEASES_FRESH_CALLS_PER_MIN=6` (≈8.6k
  fresh upstream calls/day). Cadence per artist = `max(30 min, trackedArtists / budget)`, so
  with ≤180 tracked artists every artist is checked every 30 min, and the interval stretches
  automatically as follows grow (500 artists → ~83 min) instead of raising load. Cached calls
  (detail fetches right after a fresh count change) don't consume the budget.
- Tick every 60 s; claim due `TrackedArtist` (`nextCheckAt <= now`) up to the budget,
  concurrency 2. Per artist:
  1. `discography_overview?cache=false` (fresh, ~300 bytes). If counts unchanged and
     `lastFullCheckAt` < 24 h ago → reschedule (`nextCheckAt = now + cadence ± 10 % jitter`).
  2. Otherwise fetch `artist_albums?limit=10&cache=false` + `artist_singles?limit=10&cache=false`
     (+ `appears_on?cache=false` only if any follower of this artist has `features` on, and only
     on the 24 h full check or when counts changed — features don't move the counts). Compute
     `newReleases`, push all fetched ids into `known*` (capped), store counts, `latest`,
     `lastFullCheckAt`. These detail calls happen only on a count change or once a day, so
     they are a small fraction of the budget.
  3. For each new release: upsert `Release` (unique), then hand it to the notifier.
- Same-day variants (clean + explicit versions, deluxe editions released together): releases
  from one pass with the same artist, same normalized name (lowercase, strip "(explicit)",
  "(clean)", "- deluxe" suffixes) and same date are grouped into one notification that links
  the first and lists "+1 version".
- First follow of an artist (on follow, synchronously in the bot or by the first watcher pass
  when the follow came from the dashboard): **baseline** — fill `known*` and `latest` without
  notifying. A `TrackedArtist` with no baseline yet never notifies.
- Failures: exponential backoff on that artist (`failures`, max 6 h), never crash the loop;
  429/503 from the API pause the whole watcher for `Retry-After` (default 5 min).
- `preRelease` (best-effort, daily full check only): if `artist_overview.preRelease` parses to a
  release with a future date, emit kind `prerelease` once ("Out <date> — pre-save"). If the
  shape can't be parsed, skip silently. The real release later notifies again as `release`.

### Notifier (`services/releases/notifier.ts`)

- Recipients for a release = followers of **any** of its artists (collabs reach each follower
  once, thanks to the delivery unique index), filtered by `filterAllows` and `muted`.
- **Personal** (`user:<id>`): if `prefs.dm` → DM via `client.users.send`. On Discord 50007
  (cannot DM) set `dmBlockedAt`, record `dm: "failed"`; the next `/releases` reply and the
  dashboard show a banner ("I can't DM you — open DMs from server members or turn on browser
  alerts"). A successful DM clears it. If `prefs.push` → web push to every subscription
  (`web-push`, VAPID keys from env); 404/410 delete the subscription.
- **Digest**: the notifier queues personal deliveries per user during one watcher tick and
  flushes at the end of the tick; ≥ `digestThreshold` queued releases for one user → one
  combined message instead of N. Channel posts are grouped the same way per channel.
- **Server feed** (`channel:<id>`): resolve channel from the primary's cache; check the bot's
  permissions there (ViewChannel, SendMessages, EmbedLinks, plus MentionEveryone only if the
  role is not mentionable). Missing → set `ReleaseFeed.lastError`, skip; a later success clears
  it. Role ping only via `allowedMentions: { roles: [roleId] }`.
- **Message** (Components V2, same look as the player panel): cover (640) as thumbnail or media
  gallery, "**New single** · Artist", title, date, track count, buttons `releases:play:<id>`,
  link button to Spotify, `releases:follow:<artistId>` (channel posts), `releases:mute:<artistId>`
  (DMs). Rendered in the recipient's locale (user's Discord locale isn't known in DMs → use the
  locale stored in prefs from their last interaction, else English); channel posts in the
  guild's language.
- **Play** button: in a guild, queues the release URL through `utils/playFlow.ts` (same
  permission gate as /play: `play` group, voice channel rules, fleet dispatch via
  `dispatchPlay`). In a DM (no guild), reply ephemerally with the Spotify link and "use /play
  in a server". The builder verifies first that the registered Spotify extractor plays an
  `open.spotify.com/album/…` link; if it does not, fall back to `services/collectionImport.ts`
  `resolvePlaylist` (already handles Spotify albums for /collections import) and queue that.

### Commands

Two top-level commands, because Discord sets install contexts and default member permissions
per top-level command (`structs/Bot.ts` `buildCommandPayload`), not per subcommand:

- **`/releases`** (`commands/releases.ts`) — personal, group `null`, available in guilds, DMs and
  user installs (like /lyrics).
- **`/releasefeed`** (`commands/releasefeed.ts`) — server feed, guild-only,
  `setDefaultMemberPermissions(ManageGuild)` like /settings, plus the `settings` group check at
  runtime (`canUse`), so a server that grants `settings` to DJs can also let them use it once
  the command is unhidden in Discord's integration settings.

`/releases` subcommands:

- `/releases follow artist:<autocomplete>` — autocomplete calls `/search?type=artists`
  (cached 10 min per query, 2.5 s timeout, falls back to cached/empty); accepts a pasted
  Spotify artist link. Reply: artist card + latest release + "you'll get a DM / turn on browser
  alerts" hint + filter buttons.
- `/releases unfollow artist:<autocomplete over own follows>`
- `/releases list` — paged V2 view of personal follows, latest release each, buttons for
  filters / mute / unfollow, "Notification settings" (DM on/off, link to dashboard for push).
  Empty state suggests the user's most-played artists from `playhistory` (top authors, resolved
  via artist search) as one-tap Follow buttons.
- `/releases latest` — releases from followed artists in the last 30 days (from `Release` +
  `TrackedArtist.latest`).

`/releasefeed` subcommands: `channel channel:<#text> [role:<@role>]`, `follow artist:<…>`,
`unfollow artist:<…>`, `list`, `test`, `off`. `test` posts a sample card and reports exactly
which permission is missing.


- Now-playing panel: a **🔔 Follow artist** button (`releases:followtrack`) maps the current
  track to a Spotify artist (`SpotifyService.searchTrack(title author)` → first artist id) and
  follows it for the clicker, ephemeral confirmation with Undo.

### Dashboard

- **Root tab "Releases"** (`app/(dashboard)/releases`), added to `ROOT_TABS` and the account
  menu:
  - Search box → `/api/releases/search?q=` (server-side call to the API, debounced) → artist
    cards with Follow.
  - "Following" grid: avatar, name, latest release, filter chips, mute, unfollow.
  - Notifications panel: DM toggle with blocked-DM warning; **Browser alerts** toggle →
    registers `public/sw.js`, requests permission, subscribes with the VAPID public key, POSTs
    the subscription; shows per-browser state and a "Send test" button.
  - Inbox: `ReleaseDelivery` for `user:<me>` joined with `Release`, newest first, 90 days.
  - Demo mode fixtures like other pages (`NEXT_PUBLIC_DASH_DEMO`).
- **Guild tab "Releases"** (`app/(dashboard)/servers/[guildId]/releases`), added to
  `GUILD_TABS`: channel picker (text channels from `/meta`), optional role picker, artist list
  with search-to-add, status banner from `ReleaseFeed.lastError`, "Send test post" (BotCommand
  `release_test`, result shown inline). Everyone in the guild can view; writes need `settings`
  group (`requireGroup`).
- **API routes**: `GET /api/releases/search`, `GET|POST|PATCH|DELETE /api/releases/follows`,
  `GET|PATCH /api/releases/prefs`, `GET /api/releases/inbox`, `GET /api/push/key`,
  `POST|DELETE /api/push/subscription`, `POST /api/push/test` (`ReleaseJob` `push_test`),
  `GET|PUT /api/guilds/[guildId]/releases`, `POST /api/guilds/[guildId]/releases/test`.
  Session-checked, size-bounded, same validation helpers as `shared/releases.ts`.
- **Service worker** `public/sw.js`: `push` → `showNotification(title, {body, icon: cover,
  badge, data: {url}})`; `notificationclick` → focus/open the Spotify URL (or `/releases`).
- Following from the dashboard creates the `ArtistFollow` + `TrackedArtist` (with
  `nextCheckAt = now`, no baseline) so the watcher baselines it within a minute; the page shows
  the latest release from the search payload immediately.

### Config / deploy

- New env (bot `.env` and dashboard `.env` on box83): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
  (bot only), `VAPID_SUBJECT` (`mailto:` the support address). Generated once with
  `npx web-push generate-vapid-keys`, written straight to the box `.env`, never printed.
- New dependency: `web-push` (bot). Dashboard needs no new dependency.
- Dashboard → bot requests ("send test post", "send test push") use a small dedicated
  `ReleaseJob` collection (`{kind: "feed_test"|"push_test", guildId?, userId, status, result,
  error, createdAt}`, TTL 5 min) polled every 2 s by the primary's release service, instead of
  `BotCommand`: that keeps `services/dashboardSync.ts` (a hot file other sessions edit) and the
  `BUS_COMMANDS` contract untouched.
- New bot env: `RELEASES_FRESH_CALLS_PER_MIN` (default 6), `RELEASES_ENABLED` (default on;
  kill switch for the watcher).
- Deploy with the fleet command from memory (`--profile fleet … bot bot-2 bot-3 bot-4
  dashboard`); only the primary runs the watcher.
- Copy: add the feature to `/help`, `Commands.md`, `UPDATES.md`/changelog; landing/BOT_LISTING
  only after it's live (bot-claims-vs-reality rule).

### Testing

- Unit (vitest, `tests/unit/releases.test.ts`): payload parsers against saved real responses,
  `newReleases` (old re-sort ignored, fresh release caught, unknown date), filters, collab
  dedupe key, URL parsing, limits.
- Watcher/notifier with a fake API + in-memory Mongo doubles: baseline-no-notify, single
  notification across a two-artist collab, DM 50007 sets `dmBlockedAt`, missing channel
  permission sets `lastError`, digest threshold.
- Dashboard vitest for route validation helpers; manual run in demo mode for the pages.
- Offline payload check with `scripts/dryRunCommands.ts`; live check on box83 by following an
  artist and forcing a check via a debug hook (`DebugPanel` selftest action `release_check`).

## Calls I made (owner can override)

- Command names `/releases` (personal) and `/releasefeed` (server), rather than top-level
  `/follow`.
- Server feed managed by the existing `settings` permission group, not a new group.
- Limits 100 personal / 50 per server, free for everyone.
- Poll cadence 30 min per artist (stretching under a 6 fresh calls/min budget) + 24 h full
  check; new = unseen id and dated ≤21 days ago (constant `NEW_RELEASE_WINDOW_DAYS`).
- `cache=false` on the watcher's calls so alerts aren't up to a day late.
- Features (appears-on) off by default; compilations off by default.
- DM on by default for personal follows; browser push opt-in.

## Left to the builder

- Exact V2 layout of the release card and panel button placement (panel rows are full —
  may go in the existing overflow/more row).
- Whether `EmbedLinks` is really required for V2 thumbnails (verify, then trim the check).
- `preRelease` parsing once a real non-null payload is seen; skip if absent.
- Locale fallback for DMs.
