# Onboarding: quick setup + guided tours — design

Date: 2026-11-29. Status: draft for owner approval.

## Intent

The owner is worried about learning friction (preventive; no specific incident). Bypass is small (about 25 servers, 13 users ran a command in the last 30 days), so every new server that gives up costs a lot. Clarity for 2026-11-26..29 shows 9 sessions on the home page and none on `/servers`: almost all real use happens inside Discord, and the dashboard is rarely opened.

Goal: "idiot-proof". A server admin who just added Bypass ends up with a sensible, working setup in under a minute, from wherever they are (Discord or the website), without reading docs. Anyone who opens a dashboard page understands what it does without help.

## Goals

1. **Quick setup on both surfaces**: a web wizard and a Discord `/setup` command, both driven by one shared preset definition. Finishing takes one click ("use recommended"); applying is undoable.
2. **Guided tours** on every server dashboard page and the servers list: run once automatically, replayable, always skippable.
3. **Other friction reducers**: a getting-started checklist on the server home, a plain-language help line plus "recommended" value on every settings field, empty states that name the next action, and a quick-setup button on the bot's welcome message.

## Non-goals

- 24/7 mode. It stays `/247`-only (premium-gated, and `PATCH /settings` refuses `stay247`). Quick setup never reads or writes `stay247` or `fleet.*`.
- New settings. Quick setup writes only existing `GuildSettings` fields and `permissionConfig`.
- Tours on landing/marketing pages, `/admin` or `/insights`.
- Translating the dashboard in this project. Branch `wt/i18n` is not merged into `music`, so dashboard copy is English, kept in one strings module so it can move into `messages/en.json` when i18n merges (same approach as the site assistant). Bot copy, by contrast, ships in all 28 bot locales.
- Creating roles. Bypass never requests Manage Roles (`shared/invitePermissions.ts` `NEVER_REQUESTED`), so quick setup can only pick an existing role.

## Anti-goals (would be a failure even if it "works")

- A tour or banner that blocks the page, comes back after being dismissed, or pops up on every visit.
- Quick setup that overwrites a server's custom configuration without first showing, in plain words, what will change.
- A setup that leaves members unable to play music without realising it (for example, "DJs only" bound to a role nobody has).
- A half-applied setup (settings saved, permissions not).

## Approaches considered

**Where quick setup lives** (owner picked B):
- A. Web only: simplest, but reaches almost nobody today (no `/servers` sessions in Clarity).
- **B. Web and Discord** — the same steps and presets in the dashboard and in a `/setup` command, plus a button on the welcome message. More work (a new command, bot strings in 28 locales), but it reaches people where they are.
- C. Discord only: reaches everyone, leaves the dashboard unguided.

**Tour engine** (builder's call, recommended first):
- **driver.js 1.x** (MIT, about 5 kB gzipped, no dependencies, framework-agnostic). Lazy-loaded the first time a tour starts, styled with the fest tokens. Recommended.
- react-joyride: heavier, with a history of React peer-version friction.
- Custom popover: full control, but we would own focus handling, scrolling, resize and accessibility ourselves.

## Design

### 1. Presets — `shared/quickSetup.ts`

A pure module with no Node-only imports, used by both the bot and the dashboard (same pattern as `shared/permissions.ts`).

- Input:
  - `{ preset: "friends" | "community" | "djs", djRoleId: string | null, language: string, textChannel: "keep" | "any" | string }`.
    - `language` is a bot locale code or `"auto"`.
  - Plus the server's current settings document.
- Output: `{ settings: Partial<GuildSettings>, permissionConfig: PermissionConfig }`.
  - The output must pass `parsePermissionConfig`.
- **The preset merges into the current config; it never rebuilds it** *(designer's call, from the builder check)*. Start from `resolveConfig(current)`:
  - Group modes:
    - The preset sets the modes of every group except `settings`.
    - It leaves the `settings` group's mode untouched, so it never takes settings access away from DJs who were given it.
  - `options` are overwritten per the table.
  - DJ roles:
    - A chosen DJ role is **added** to `djRoles`.
    - Existing DJ roles are never removed; `services/serverPlaylists.ts` relies on them for playlist editing.
  - Untouched: `instanceChannels` (fleet pins) and every allow/deny list.
  - Legacy fields: keep `djRoleId` and `voteSkipPercentage` in step exactly as `savePermissionConfig` does today, and include them in the undo snapshot.
- **Text channel**:
  - `"keep"` leaves `allowedTextChannels` as it is. That is the default, and what "Use recommended" sends.
  - `"any"` clears it.
  - A channel id sets it to `[id]`.
- **Language**:
  - The step preselects the current value, which is `"auto"` on most servers. "Auto" is shown as "Each member's own Discord language (recommended)".
  - "Use recommended" never changes the language.
  - A language equal to the current value is not shown as a change. "Detected" never means `preferred_locale`.
- `recommendPreset(memberCount, hasDjRole)` *(designer's call, from the builder check)*:
  - `"community"` only when the server is over 30 members **and** already has a DJ role (an existing `djRoles` entry or legacy `djRoleId`, or one picked in the wizard). Otherwise `"friends"`.
  - So "Use recommended and finish" can never lock members out: it yields Friends on a server with no DJ role.
- `describePreset(...)`: the plain-language summary lines shown before Apply, for example "Everyone can add songs" or "Only DJs can change the volume". Returned as i18n keys plus params, so the bot and the dashboard render them in their own copy systems.

| Field | Friends | Community | DJs only |
|---|---|---|---|
| play, playback, lyrics_view | everyone | everyone | play/playback: dj, lyrics: everyone |
| skip, queue | everyone | dj | dj |
| volume, effects, loop_autoplay, stop_leave | everyone | dj | dj |
| settings | unchanged | unchanged | unchanged |
| djRoles | current + chosen role | current + chosen role | current + chosen role |
| options.voteSkip | off | on, 50% | off |
| options.requesterCanSkipOwn | true | true | false |
| options.aloneIsDj | true | true | true |
| autoplay | true | false | false |
| preventDuplicates | false | true | true |
| maxQueueSize | 100 | 200 | 100 |
| maxSongDuration (s, 0 = unlimited) | 0 | 600 | 0 |
| defaultVolume | 80 | 70 | 70 |
| autoLeaveEmpty / autoLeaveTimeout | true / 300 | true / 300 | true / 300 |
| language | chosen | chosen | chosen |
| allowedTextChannels | per `textChannel` (keep / any / [id]) | same | same |

Values in this table are the starting proposal. The builder may tune numbers but must keep the shape: Friends = open, Community = everyone adds and votes while DJs control, DJs only = locked down.

### 2. Applying and undo

- **Apply** is one Mongo `findOneAndUpdate` with a single `$set` covering:
  - the preset's settings keys;
  - `permissionConfig`;
  - a snapshot `quickSetup`.
- A single write means it is never half-applied.
- `quickSetup = { preset, surface: "web" | "discord", appliedAt, appliedBy, previous }`.
  - `previous` holds the prior values of exactly the keys this apply wrote.
  - When there was no saved `permissionConfig`, `previous.permissionConfig` is stored as `null`, so legacy `djRoleId` behaviour comes back on undo.
- After the write: `publishSettingsChanged` / settingsBus, plus a guild audit entry `quicksetup.apply`.
- **Undo** restores `previous` with one `$set`, clears `quickSetup.previous` and writes audit `quicksetup.undo`.
  - Undo is available for 7 days after apply, one level deep.
  - If settings were edited after the apply, undo still restores the snapshot. Its confirmation says "This also reverts changes made after <date>."
- Both `GuildSettings` schemas gain `quickSetup: Mixed, default null`: the bot's `models/GuildSettings.ts` and the dashboard's `lib/models/GuildSettings.ts`.
- A server counts as "set up" when `quickSetup.appliedAt` is set, or when it has a saved `permissionConfig` or any non-default setting. Such servers are not nagged.

### 3. Guardrails (the "idiot-proof" rules, on both surfaces)

- One decision per screen. Every screen has the recommended choice preselected.
- The first screen has "Use recommended and finish". It goes straight to the summary with:
  - the recommended preset (section 1);
  - the language and text channels unchanged;
  - the existing DJ roles kept.
- Nothing is saved until Apply. The summary lists, in plain words, what members will be able to do, plus the settings that change versus the current values.
- "Community" or "DJs only" with **no DJ role at all** shows a warning on the summary: "No DJ role: only admins (and anyone alone with Bypass) will control volume, the queue and stopping." It is followed by two buttons, "Pick a DJ role" and "Use Friends instead". Apply still works after the warning; it is a warning, not a block.
- **Role member counts** *(designer's call, from the builder check)*:
  - No privileged Server Members intent is enabled for this feature; the bot stays on `Guilds` + `GuildVoiceStates`.
  - The builder first tests Discord's role member-count REST endpoint (`GET /guilds/{id}/roles/member-counts`) with the bot token.
  - If it works, both surfaces show counts. A chosen role with 0 members gets the same warning: "Nobody has this role yet…".
  - If it does not work, counts are omitted. Choosing a role then shows a neutral reminder: "Make sure someone has this role, or only admins will control the music."
- The text-channel picker lists only text channels where Bypass can View Channel and Send Messages. Default is "Any channel".
- Only members who pass the `settings` permission group can apply or undo (the same check as `PATCH /settings`). Everyone else sees, plainly, who can do it ("Ask a server admin…").
- Errors are shown in plain words with a retry. A failed apply leaves everything as it was.

### 4. Web wizard

- **Route**: `/servers/[guildId]/setup`, in the fest design world, inside the same `GuildGate` as the other server pages.
- **Entry points**:
  - the checklist card (section 6);
  - a "Set up" badge on server tiles in `/servers` for servers that are not set up;
  - a slim banner at the top of the server's Settings page while the server is not set up;
  - the site assistant's sitemap: add the page so the assistant can navigate there.
- **Steps**: preset (3 cards, with the recommended one marked) → DJ role (only when the preset uses dj modes; reuse `components/fest/permissions/RolePicker`, showing member counts when available, with the current DJ role preselected) → language (current value preselected) → music channel (optional, "Keep as is" preselected) → summary → Apply.
  - Back and Next on every step, plus a progress indicator.
- **After Apply**, a done screen with:
  - Undo;
  - "Play your first song: type `/play` in Discord", with a copy button;
  - a link to the Player page.
- **API**, all same-origin-checked like the existing guild routes, and all requiring `requireGroup(access, "settings")` except `GET`:
  - `GET /api/guilds/[guildId]/setup` returns `{ setUp, quickSetup (without previous values), recommendedPreset, memberCount, roles (with member counts when available), postable text channels, current language / DJ roles / allowedTextChannels }`.
  - `POST /api/guilds/[guildId]/setup` takes `{ preset, djRoleId, language, textChannel }`, validates against the guild, applies, and returns the new settings.
  - `POST /api/guilds/[guildId]/setup/undo`.
- **Demo mode** (`NEXT_PUBLIC_DASH_DEMO=1`, guild `demo`): the wizard runs end to end against the demo engine, without writes.

### 5. Discord `/setup`

- **Command**: a new top-level `/setup`.
  - Registered by the primary instance only, like other commands.
  - Default member permissions: Manage Server, so it is hidden from regular members. The handler still checks the `settings` group.
  - Ephemeral, Components V2, the same steps as the web:
    - preset: 3 buttons, the recommended one primary;
    - "Use recommended and finish";
    - DJ role: `RoleSelectMenu`;
    - language: a string select;
    - text channel: `ChannelSelectMenu` limited to text channels, re-checking postability on submit;
    - summary, Apply, then Undo.
- **Language select**: Discord caps a select at 25 options and the bot has 28 locales plus "auto".
  - The select offers "Auto (each member's own language)", then the current value, then the most-used remaining locales up to 25. The current value is preselected.
  - A hint points to `/settings language` for the rest.
- **Text channel**: "Keep as is" is preselected.
- **State**:
  - Held per user and guild in a short-lived in-memory map with a 10-minute TTL, keyed through `customId`s handled by `structs/componentRouter`.
  - On expiry, the message says the setup timed out and offers to start again.
  - Fleet: only the primary instance handles it, the same as the other commands.
- **Writes**: through `shared/quickSetup.ts`, then the bot's existing settings persistence and cache invalidation (settingsBus), then a `botevents` telemetry event `setup_applied` / `setup_undone`.
- **Welcome message** (`services/welcome.ts`): adds a "⚡ Quick setup" button (`setup:open`).
  - Anyone can click it. A member without the `settings` group gets an ephemeral "Only server admins can run setup — ask one to press this button or type /setup."
  - Admins get the same ephemeral flow as `/setup`.
- **Help**: `/help` and the commands catalog (`/commands`, the landing command pages) list `/setup`.
- **Copy**: all bot strings go in `locales/en.json` under `setup.*` and are translated to the other 27 locales with the existing `scripts/translateLocales.mjs`.

### 6. Getting-started checklist (server home)

- A card at the top of the server's Fleet page.
- For members who pass the `settings` group, the steps are:
  1. Bypass added ✓
  2. Quick setup: done when the server is set up (section 2).
  3. Play your first song: done when `totalSongsPlayed > 0`.
  4. Take the tour of this page: done when the local tour state says so.
  5. Optional: add more Bypass bots for more voice channels. Shown only when fleet invites exist.
- Each undone step has one button that does it: open the wizard, copy `/play`, start the tour, or invite.
- The card can be hidden; it remembers that per browser and server, and auto-hides when all steps are done.
- Members without the `settings` group see a one-line hint ("Type /play in Discord to start") instead.

### 7. Guided tours

- **Engine**: see Approaches. Lazy-loaded so it adds nothing to the initial bundle of any page.
- **Pages**: `/servers`, server home (Fleet), Player, Permissions, Settings, Activity. Each has 3–6 steps, one plain sentence per step.
  - Targets are `data-tour="<page>.<id>"` attributes added to the existing components.
  - The Fleet tour must explain how to read the festival bill: stages = bots, the NOW line, a set = a song.
- **Auto-start**:
  - Once per page per browser (localStorage `bypass_tours_v1`), only after the page's data has loaded (never over skeletons), and never while another dialog or the assistant panel is open.
  - Dismissing or finishing counts as done; it never auto-starts again.
  - When localStorage is unavailable, tours do not auto-start at all, rather than starting on every visit.
- **Replay**: a "?" button in the fest TopBar, "Tour this page", visible on pages that have a tour.
- **Behaviour**:
  - Esc, the close button and "Skip tour" all end it. Keyboard navigable, with focus returned to where it was.
  - Respects `prefers-reduced-motion`.
  - A step whose target is missing or hidden (for example, on mobile) is skipped; a tour whose targets are all missing does not start.
  - Works at 400 px width.
- **Last step** of every tour: "Still stuck? Ask the assistant". The button opens the site assistant bubble.

### 8. Settings help and empty states

- **Settings fields**: every field in `components/fest/settings/sections.tsx` has a one-line plain explanation (several already do) and a "Recommended: X" hint.
  - "Recommended" comes from the server's quick-setup preset: the one it applied (unless undone), else the one recommended for it (GET /setup); the model default where the preset does not set the field. No hint shows until GET /setup has answered. (Final-review ruling; this used to say "the Community preset", which contradicted the wizard on most servers.)
  - Each section gets a "Reset to recommended" action that changes the draft only; the user still presses Save.
- **Empty states**: every server page names the next action when empty.
  - Player with nothing playing: "Type `/play <song>` in Discord or press Add song."
  - Activity with no data yet, and Collections empty: explain why, and give the action.
  - The builder audits each page.

### 9. Telemetry

- GA4 events, with no message text or IDs beyond what existing events send:
  - `tour_start`, `tour_complete`, `tour_skip` with `{ page }`;
  - `setup_start`, `setup_apply`, `setup_undo` with `{ preset, surface }`;
  - `checklist_action` with `{ step }`.
- Added to `docs/growth/TRACKING_PLAN.md` and `lib/analytics/track.ts`.
- Bot: `botevents` `setup_applied` / `setup_undone` with `{ preset }`.

## Constraints

- Next.js 15 App Router, Tailwind 4, the fest design system (`DESIGN.md`, `components/fest/ui.tsx`), no MUI.
- Landing pages' bundle and performance are untouched (see `landing-perf` decisions).
- Every write goes through the existing guards: same-origin, `getGuildAccess`, `requireGroup(access, "settings")`, the audit log and settingsBus.
- Dashboard copy lives in `dashboard/src/components/onboarding/strings.ts`, English. Bot copy is in all 28 locales.
- Shared logic sits in `shared/` with no Node-only imports, and has unit tests: preset mapping, `parsePermissionConfig` validity for every preset, snapshot/undo round-trip, recommendation thresholds.
- The bot image omits devDependencies, so any new runtime import goes in `dependencies`. This applies to driver.js on the dashboard side too.
- Accessibility: keyboard, focus management, ARIA labels, reduced motion. Works at 400 px.

## Left to the builder

- Exact tour step copy and which elements each tour points at (within 3–6 steps per page).
- Exact preset numbers within the shape above.
- File layout under `components/onboarding/` and `services/` / `commands/setup.ts`.
- Visual design of the wizard, checklist and tour popovers, within the fest world.
- Whether the wizard's role and channel data comes from existing routes (`meta`) or the new `GET /setup`.
