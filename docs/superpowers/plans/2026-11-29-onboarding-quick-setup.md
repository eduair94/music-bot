# Onboarding: Quick Setup + Guided Tours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new server admin gets a safe, working Bypass setup in one click, from Discord (`/setup`, welcome button) or the web wizard. Every server dashboard page explains itself with a skippable tour, a getting-started checklist, field help and actionable empty states.

**Architecture:** One pure preset module in `shared/quickSetup.ts` turns `(current settings, choices)` into a single Mongo `$set`, which includes an undo snapshot. The dashboard applies it through new `/api/guilds/[id]/setup` routes. The bot applies it through `services/quickSetup.ts`. Both reuse the existing settings bus and permission evaluator. Tours use driver.js, lazy-loaded, with steps registered per page against `data-tour` attributes.

**Tech Stack:** TypeScript, discord.js 14 (Components V2), Next.js 15 App Router, Tailwind 4, mongoose, vitest (bot: `npm test` → `vitest run --dir tests/unit`; dashboard: `cd dashboard && npm test` → `vitest run --dir src`), driver.js 1.x.

**Spec:** `docs/superpowers/specs/2026-11-29-onboarding-quick-setup-design.md`. It is binding; this plan argues from it.

## Global Constraints

- Presets are `"friends" | "community" | "djs"`.
- Values: use the spec §1 table verbatim.
  - Friends: all groups everyone, voteSkip off, requesterCanSkipOwn true, autoplay true, preventDuplicates false, maxQueueSize 100, maxSongDuration 0, defaultVolume 80.
  - Community:
    - play, playback and lyrics_view everyone; skip, queue, volume, effects, loop_autoplay and stop_leave dj.
    - voteSkip on at 50%, requesterCanSkipOwn true, autoplay false, preventDuplicates true.
    - maxQueueSize 200, maxSongDuration 600, defaultVolume 70.
  - DJs only:
    - every group dj except lyrics_view, which is everyone.
    - voteSkip off, requesterCanSkipOwn false, autoplay false, preventDuplicates true.
    - maxQueueSize 100, maxSongDuration 0, defaultVolume 70.
  - All three: aloneIsDj true, autoLeaveEmpty true, autoLeaveTimeout 300.
- The preset merges into `resolveConfig(current)`.
  - It never changes the `settings` group mode, `instanceChannels`, or any allow/deny list.
  - It never removes a DJ role; a chosen role is appended if absent.
  - `djRoleId` = `djRoles[0] ?? null` and `voteSkipPercentage` = `options.voteSkip.percentage` are kept in step (same as `savePermissionConfig`).
- `defaultVolume` written = `min(preset value, current maxVolume ?? 100)`.
- `recommendPreset(memberCount, hasDjRole)` = `"community"` iff `memberCount > 30 && hasDjRole`, else `"friends"`.
- Text channel choice: `"keep"` (the default, and what "Use recommended" sends) leaves `allowedTextChannels` alone; `"any"` sets `[]`; a snowflake sets `[id]`.
- Language: the current value is preselected. "Use recommended" never changes it. `"auto"` is labelled "Each member's own Discord language (recommended)". Never derive it from `preferred_locale`.
- Apply = exactly one `findOneAndUpdate` with one `$set` (settings keys + `permissionConfig` + `djRoleId` + `voteSkipPercentage` + `quickSetup`).
  - `quickSetup = { preset, surface: "web" | "discord", appliedAt (ISO string), appliedBy (user id), previous, applied }`.
  - Undo is one `$set` of `previous` plus `quickSetup.previous = null`. It is available 7 days (`UNDO_WINDOW_MS = 604800000`), one level deep.
  - An apply whose resulting values equal the current values is a no-op: no write, existing snapshot kept.
- Never read or write `stay247` or `fleet.*`. No new privileged intents; the bot stays on `Guilds` + `GuildVoiceStates`.
- Role member counts come only from `GET /guilds/{id}/roles/member-counts` (bot token). On any failure the counts are `null` and the UI shows the neutral reminder "Make sure someone has this role, or only admins will control the music."
- Warnings:
  - Community or DJs only with no DJ role at all: "No DJ role: only admins (and anyone alone with Bypass) will control volume, the queue and stopping." with actions "Pick a DJ role" and "Use Friends instead".
  - A chosen role with count 0: "Nobody has this role yet — until someone does, only admins (and anyone alone with Bypass) can control the music."
  - Warnings never block Apply.
- Apply/undo require the `settings` permission group: `requireGroup(access, "settings")` on the web, `canUse`/`evaluate` for group `settings` in the bot. `/setup` has `setDefaultMemberPermissions(ManageGuild)`.
- The text-channel picker lists only text channels where the bot has View Channel + Send Messages.
- Dashboard copy is English, only in `dashboard/src/components/onboarding/strings.ts`. Bot copy goes in `locales/en.json` under `setup.*`, translated to all 27 other locales with `node scripts/translateLocales.mjs`.
- Tours:
  - driver.js is lazy-loaded (dynamic `import()` on first start) and is listed in `dashboard` `dependencies`.
  - Tour state lives in localStorage `bypass_tours_v1`; when unavailable, tours never auto-start.
  - Pages: `/servers`, server home, player, permissions, settings, activity, with 3–6 steps each.
  - The last step offers "Still stuck? Ask the assistant".
- GA4 events: `tour_start` / `tour_complete` / `tour_skip` `{ page }`, `setup_start` / `setup_apply` / `setup_undo` `{ preset, surface }`, `checklist_action` `{ step }`. No message text, no IDs.
- The landing pages' bundle stays untouched. Fest design system only (`DESIGN.md`, `components/fest/ui.tsx`). Works at 400 px, keyboard and screen-reader usable, honours `prefers-reduced-motion`.
- Runtime imports must be in `dependencies` (production images omit devDependencies).

## Review Focus

1. **Legacy server** (`djRoleId` set, `permissionConfig` null) runs quick setup, then undo. Expected: the merge starts from `migrateFromLegacy`, so the DJ role survives; undo restores `permissionConfig: null` and the original `djRoleId`. Test in Task 1.
2. **Double Apply** (double click, or `/setup` Apply pressed twice). Expected: the second apply is a no-op, and the snapshot still holds the ORIGINAL values, so undo returns to the pre-setup state. Tests in Tasks 1 and 3.
3. **`maxVolume` below the preset `defaultVolume`** (e.g. maxVolume 50). Expected: defaultVolume written as 50, never a value the settings validator would reject. Test in Task 1.
4. **Expired or orphaned Discord flow.** A button is clicked after the 10-minute TTL or a bot restart, or a non-admin presses the welcome button. Expected: an ephemeral plain message ("This setup expired — run /setup again", or "Only server admins can run setup…"), never "This interaction failed", and no write. Tests in Tasks 6 and 7.
5. **Tour edge cases.** localStorage throws (private mode), the target is hidden at 400 px, or the user presses Esc mid-tour. Expected: no auto-start loop, hidden steps skipped, Esc counts as done with focus returned. Tests in Task 8.

---

### Task 1: Shared preset module

**Files:**
- Create: `shared/quickSetup.ts`
- Test: `tests/unit/quickSetup.test.ts`

**Interfaces:**
- Consumes: `shared/permissions.ts`: `resolveConfig`, `parsePermissionConfig`, `PermissionConfig`, `Group`, `GROUPS`.
- Produces (exact names, used by Tasks 3, 5, 6, 7, 10):
  - `type PresetId = "friends" | "community" | "djs"`; `const PRESET_IDS: readonly PresetId[]`
  - `type TextChannelChoice = "keep" | "any" | string`
  - `interface QuickSetupInput { preset: PresetId; djRoleId: string | null; language: string; textChannel: TextChannelChoice }`
  - `interface QuickSetupRecord { preset: PresetId; surface: "web" | "discord"; appliedAt: string; appliedBy: string; previous: Record<string, unknown> | null; applied: Record<string, unknown> }`
  - `type SettingsLike = Record<string, unknown>` (the stored settings doc, or the defaults)
  - `const UNDO_WINDOW_MS = 604_800_000`
  - `const PRESET_SETTINGS: Record<PresetId, { autoplay: boolean; preventDuplicates: boolean; maxQueueSize: number; maxSongDuration: number; defaultVolume: number; autoLeaveEmpty: boolean; autoLeaveTimeout: number }>`
  - `const RECOMMENDED_SETTINGS` = `PRESET_SETTINGS.community` (Task 10 reads it)
  - `function hasDjRole(current: SettingsLike): boolean`: true when `resolveConfig(current).djRoles.length > 0`
  - `function recommendPreset(memberCount: number, hasDjRole: boolean): PresetId`
  - `function isSetUp(current: SettingsLike): boolean`: true when `quickSetup?.appliedAt` exists, or `permissionConfig` is saved, or any key in `PRESET_SETTINGS.friends` differs from the model default (defaults: autoplay false, preventDuplicates false, maxQueueSize 100, maxSongDuration 0, defaultVolume 80, autoLeaveEmpty true, autoLeaveTimeout 300)
  - `function buildApply(current: SettingsLike, input: QuickSetupInput, meta: { surface: "web" | "discord"; userId: string; now: Date }): { noop: true } | { noop: false; set: Record<string, unknown>; config: PermissionConfig; changed: string[] }`
  - `function buildUndo(current: SettingsLike, now: Date): { ok: true; set: Record<string, unknown>; editedSince: boolean } | { ok: false; reason: "none" | "expired" }`
  - `type SummaryKey` = `"play.everyone" | "play.dj" | "skip.everyone" | "skip.vote" | "skip.dj" | "control.everyone" | "control.dj" | "requesterOwn" | "autoplay.on" | "autoplay.off" | "duplicates.blocked" | "songLimit.10min" | "aloneIsDj"`
  - `function describePreset(preset: PresetId): SummaryKey[]`
  - `type SetupWarning = "no_dj_role" | "empty_role" | "role_count_unknown"`
  - `function setupWarnings(input: QuickSetupInput, ctx: { currentHasDjRole: boolean; chosenRoleCount: number | null }): SetupWarning[]`
    - `no_dj_role`: preset ≠ friends, no chosen role and no current role.
    - `empty_role`: a chosen role has count 0.
    - `role_count_unknown`: a chosen role and count null.
  - `function diffForSummary(current: SettingsLike, set: Record<string, unknown>): { key: string; before: unknown; after: unknown }[]`: changed plain settings keys only; `permissionConfig` is excluded (summarised by `describePreset`).

- [ ] **Step 1: Write failing tests** in `tests/unit/quickSetup.test.ts`:
  - `recommendPreset`:
    - `(30, true)` → `"friends"`; `(31, true)` → `"community"`; `(500, false)` → `"friends"`.
  - `buildApply` with current `{}` (defaults) and input `{ preset: "community", djRoleId: "111111111111111111", language: "auto", textChannel: "keep" }`:
    - `set.permissionConfig.groups.skip.mode === "dj"` and `groups.play.mode === "everyone"`.
    - `groups.settings.mode === "admins"` (unchanged default).
    - `djRoles` deep-equals `["111111111111111111"]`.
    - `set.djRoleId === "111111111111111111"` and `set.voteSkipPercentage === 50`.
    - `set.maxQueueSize === 200` and `set.maxSongDuration === 600`.
    - `"allowedTextChannels" in set === false`.
    - `set.quickSetup.previous.permissionConfig === null`.
    - `parsePermissionConfig(set.permissionConfig).ok === true`.
  - Merge keeps custom state. Current has `permissionConfig` with `djRoles: ["222…"]`, `groups.settings.mode: "dj"`, `groups.play.denyRoles: ["333…"]`, `instanceChannels: { "2": ["444…"] }`. After a `"friends"` apply with `djRoleId: null`:
    - `djRoles` deep-equals `["222…"]`;
    - `settings.mode === "dj"`;
    - `play.denyRoles` deep-equals `["333…"]`;
    - `instanceChannels` deep-equals `{ "2": ["444…"] }`.
  - Legacy round trip:
    - Current `{ djRoleId: "555…", permissionConfig: null }`, a `"djs"` apply, then `buildUndo` on the merged result.
    - `undo.set.permissionConfig === null` and `undo.set.djRoleId === "555…"`.
  - Double apply:
    - Applying the same input to the result of the first apply returns `{ noop: true }`.
  - Clamp: `maxVolume: 50` → `set.defaultVolume === 50`.
  - Text channel:
    - `"any"` → `set.allowedTextChannels` deep-equals `[]`.
    - `"666…"` → `["666…"]`.
  - Undo:
    - `buildUndo` with `appliedAt` 8 days before `now` → `{ ok: false, reason: "expired" }`.
    - With no snapshot → `reason: "none"`.
    - When a current value differs from `applied` → `editedSince === true`.
  - `setupWarnings`: community, no role, `currentHasDjRole: false` → `["no_dj_role"]`; count 0 → includes `"empty_role"`; count null → `"role_count_unknown"`.
  - `isSetUp({})` false; `isSetUp({ autoplay: true })` true; `isSetUp({ quickSetup: { appliedAt: "x" } })` true.
  - `describePreset("community")` includes `"skip.vote"` and `"control.dj"`.
- [ ] **Step 2:** Run `npm test -- quickSetup`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `shared/quickSetup.ts`, pure with no Node-only imports, deep-copying via `structuredClone`. `previous` holds the current value (or `null` when absent) of every key in `set` except `quickSetup`. `applied` holds the written values.
- [ ] **Step 4:** Run `npm test -- quickSetup`, then the full `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(setup): shared quick-setup presets with merge, snapshot and undo`. Include the spec and this plan file in the same commit (they are untracked in the main checkout).

### Task 2: Dashboard Discord helpers (role counts, bot-postable channels)

**Files:**
- Modify: `dashboard/src/lib/discord.ts`
- Create: `dashboard/src/lib/channel-permissions.ts` (extract the overwrite math from `app/api/guilds/[guildId]/meta/route.ts` and make the route use it)
- Test: `dashboard/src/lib/channel-permissions.test.ts`, `dashboard/src/lib/discord.role-counts.test.ts`

**Interfaces:**
- Produces:
  - `fetchRoleMemberCounts(guildId: string): Promise<Record<string, number> | null>` calls `GET /guilds/{id}/roles/member-counts` with the bot token; it returns null on any non-2xx, a network error or a non-object body, and caches for 60 s.
  - `canBotPost(channel, botMember, roles, guildId): boolean` checks View Channel (1024) and Send Messages (2048) after overwrites.
  - `fetchBotPostableTextChannels(guildId: string): Promise<{ id: string; name: string; parentName: string | null }[]>` fetches the bot's own member via `fetchGuildMember(guildId, <bot user id from the existing env the dashboard uses for bot REST>)`.

- [ ] **Step 1:** Write tests.
  - `canBotPost`:
    - false when an @everyone overwrite denies View and the bot role does not allow it back;
    - true when a role overwrite allows Send;
    - true for an Administrator role.
  - `fetchRoleMemberCounts` with `fetch` mocked:
    - `{ "1": 3 }` → `{ "1": 3 }`;
    - 404 → `null`;
    - throw → `null`.
- [ ] **Step 2:** Run `cd dashboard && npm test -- channel-permissions discord.role-counts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The meta route keeps identical output; refactor only.
- [ ] **Step 4:** Live check. Run one curl from box83 against Discord's role-count endpoint for the support guild, using the bot token **read inside the remote shell from `/root/music-bot/.env`** (never printed). Record in the report whether it returns 200 and a map. If it does not, the code path stays and returns null; note it.
- [ ] **Step 5:** Run the tests and `npx tsc --noEmit` (dashboard). Expected: PASS.
- [ ] **Step 6:** Commit `feat(dashboard): role member counts and bot-postable channel helpers`.

### Task 3: Dashboard setup lib + API routes

**Files:**
- Modify: `dashboard/src/lib/models/GuildSettings.ts` (add `quickSetup: { type: Schema.Types.Mixed, default: null }`)
- Modify: `dashboard/src/lib/settings-schema.ts` (`quickSetup` is read-only: strict PATCH refuses it)
- Create: `dashboard/src/lib/quick-setup.ts`
- Create: `dashboard/src/app/api/guilds/[guildId]/setup/route.ts` (GET, POST), `.../setup/undo/route.ts` (POST)
- Test: `dashboard/src/lib/quick-setup.test.ts`

**Interfaces:**
- Consumes: Task 1 (`buildApply`, `buildUndo`, `recommendPreset`, `hasDjRole`, `isSetUp`, `setupWarnings`, `describePreset`, `diffForSummary`); Task 2 helpers; `settingsDocument`, `publishSettingsChanged`, `writeGuildAudit`, `getGuildAccess`, `requireGroup`, `isSameOrigin`; `fetchGuildRoles`.
- Produces:
  - `parseSetupBody(body: unknown, ctx: { roleIds: Set<string>; postableChannelIds: Set<string>; languages: Set<string> }): { ok: true; input: QuickSetupInput } | { ok: false; error: string }`
  - `readSetupState(access): Promise<SetupState>`, where `SetupState = { setUp: boolean; canApply: boolean; quickSetup: Omit<QuickSetupRecord, "previous" | "applied"> & { undoUntil: string | null; editedSince: boolean } | null; recommendedPreset: PresetId; memberCount: number | null; roles: { id: string; name: string; color: number; count: number | null }[]; countsAvailable: boolean; textChannels: { id; name; parentName }[]; current: { language: string; djRoles: string[]; allowedTextChannels: string[] } }`
  - `applyQuickSetup(access, input): Promise<{ ok: true; noop: boolean; settings: Record<string, unknown> }>` performs one `findOneAndUpdate`, `publishSettingsChanged(guildId, changed)` and audit `"quicksetup.apply"`.
  - `undoQuickSetup(access): Promise<{ ok: true } | { ok: false; reason: "none" | "expired" }>` writes audit `"quicksetup.undo"`.
  - Routes:
    - `GET /api/guilds/[guildId]/setup` → `SetupState`.
    - `POST /api/guilds/[guildId]/setup` → `{ ok, noop, settings }`, 400 `{ error }`, 403 from `requireGroup`.
    - `POST /api/guilds/[guildId]/setup/undo` → `{ ok }`, or 409 `{ error, reason }`.
  - `languages` = the codes in `components/fest/settings/model.ts` `LANGUAGES` plus `"auto"`.
  - `memberCount` comes from the guild's approximate count, if the existing guild fetch exposes it; null otherwise.

- [ ] **Step 1:** Write tests with the mongoose model, bus and audit mocked (follow existing `lib/*.test.ts` mocking style):
  - `parseSetupBody` rejects an unknown preset, a role id not in `roleIds`, a channel not in `postableChannelIds`, and a language not in `languages`. It accepts `textChannel: "keep"`.
  - `applyQuickSetup`:
    - calls `findOneAndUpdate` exactly once with a `$set` containing `quickSetup` and `permissionConfig`;
    - calls the audit with `"quicksetup.apply"`;
    - on a second identical call (the model returns the applied doc), performs no write and returns `noop: true`.
  - `undoQuickSetup` with an expired snapshot → `{ ok: false, reason: "expired" }` and no write.
  - `canApply` is false when `requireGroup` would refuse.
- [ ] **Step 2:** Run `cd dashboard && npm test -- quick-setup`. Expected: FAIL.
- [ ] **Step 3:** Implement the lib and routes.
  - Same-origin check on POSTs. `requireGroup(access, "settings")` on POSTs.
  - GET is open to any guild member; it reports `canApply`.
- [ ] **Step 4:** Run the tests and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(dashboard): quick-setup API with single-write apply and undo`.

### Task 4: Discord `quickSetup` persistence in the bot

**Files:**
- Modify: `models/GuildSettings.ts` (add `quickSetup: { type: Schema.Types.Mixed, default: null }` and the `IGuildSettings` field)
- Create: `services/quickSetup.ts`
- Modify: `services/telemetry/events.ts` / its `GuildEventType` (add `"setup_applied" | "setup_undone"`), plus wherever the guild-event sink is invoked
- Test: `tests/unit/quickSetupService.test.ts`

**Interfaces:**
- Consumes: Task 1; `GuildSettingsService.getInstance().getSettings / updateSettings` (`updateSettings` returns `null` on a DB error, which must be treated as failure).
- Produces:
  - `applyQuickSetupForGuild(guild: Guild, input: QuickSetupInput, userId: string): Promise<{ ok: true; noop: boolean } | { ok: false; reason: "db" }>`
  - `undoQuickSetupForGuild(guild: Guild): Promise<{ ok: true; editedSince: boolean } | { ok: false; reason: "none" | "expired" | "db" }>`
  - `fetchRoleMemberCountsBot(guild: Guild): Promise<Record<string, number> | null>` uses `guild.client.rest.get(\`/guilds/${guild.id}/roles/member-counts\`)` and returns null on any error.
  - `postableTextChannels(guild: Guild): { id: string; name: string }[]` lists text channels where `guild.members.me` has ViewChannel + SendMessages.

- [ ] **Step 1:** Write tests with `GuildSettingsService` stubbed:
  - Apply calls `updateSettings` once with a `$set`-shaped object containing `quickSetup.surface === "discord"`.
  - An `updateSettings` null → `{ ok: false, reason: "db" }`.
  - Noop → no `updateSettings` call.
  - Undo expired → `reason: "expired"`.
  - Counts: the REST rejecting → `null`.
- [ ] **Step 2:** Run `npm test -- quickSetupService`. Expected: FAIL.
- [ ] **Step 3:** Implement and emit the guild telemetry event on apply and undo.
- [ ] **Step 4:** Run `npm test` and `npx tsc --noEmit` (root). Expected: PASS.
- [ ] **Step 5:** Commit `feat(bot): quick-setup apply/undo service`.

### Task 5: Web wizard `/servers/[guildId]/setup`

**Files:**
- Create: `dashboard/src/app/(dashboard)/servers/[guildId]/setup/page.tsx`
- Create: `dashboard/src/components/onboarding/strings.ts`, `SetupWizard.tsx`, `PresetStep.tsx`, `RoleStep.tsx`, `LanguageStep.tsx`, `ChannelStep.tsx`, `SetupSummary.tsx`, `SetupDone.tsx`, `wizardState.ts`
- Modify: `dashboard/src/lib/dash/demo.ts` (a `demoSetupState()` and a demo apply that writes nothing); `dashboard/src/lib/assistant/sitemap.ts` (`GUILD_PAGES["/setup"] = "quick setup"`); `dashboard/src/lib/analytics/track.ts` (setup events); `docs/growth/TRACKING_PLAN.md`
- Test: `dashboard/src/components/onboarding/wizardState.test.ts`, `strings.test.ts`

**Interfaces:**
- Consumes: Task 3 routes and `SetupState`; Task 1 `describePreset`, `setupWarnings`, `diffForSummary`, `PRESET_IDS`, `RECOMMENDED_SETTINGS`; `guildApi`; `RolePicker`; fest `ui.tsx`; `isDemo`.
- Produces:
  - `wizardState.ts`: a reducer `wizardReducer(state, action)` with steps `"preset" | "role" | "language" | "channel" | "summary" | "done"`.
    - The `role` step is skipped when preset = friends.
    - `useRecommended` jumps to `summary` with `{ preset: recommendedPreset, djRoleId: null, language: current.language, textChannel: "keep" }`.
    - `back` from `summary` returns to the last visited step.
  - `strings.ts` exports every UI string, including an English label for every `SummaryKey` and `SetupWarning`.

- [ ] **Step 1:** Write tests.
  - Reducer:
    - friends skips role;
    - `useRecommended` lands on summary with `textChannel: "keep"` and the current language;
    - `back` works.
  - `strings.test.ts`: every `SummaryKey` and `SetupWarning` has a non-empty label.
- [ ] **Step 2:** Run `cd dashboard && npm test -- wizardState strings`. Expected: FAIL.
- [ ] **Step 3:** Implement the page and components per spec §3–4.
  - One decision per screen, the recommended choice preselected, Back/Next and a progress indicator.
  - Summary: plain lines plus the before→after diff plus warnings, each warning with its two actions.
  - Apply is disabled while pending. Errors show in plain words with Retry.
  - The done screen has Undo, a copy-`/play` button and a link to Player.
  - While `quickSetup.undoUntil` is in the future, the wizard's first screen also offers "Undo last setup". Its confirmation adds "This also reverts changes made after <date>" when `editedSince` is true.
  - Members with `canApply === false` see the read-only explanation "Ask a server admin…".
  - Demo works without writes. GA events fire.
- [ ] **Step 4:** Run the tests, `npx tsc --noEmit` and `npm run build` (dashboard). Expected: PASS.
- [ ] **Step 5:** Check it visually in demo mode (`/servers/demo/setup`) at 1280 px and 400 px with Playwright (screenshots under `.playwright-mcp/`). Use the one-click path and the full path.
- [ ] **Step 6:** Commit `feat(dashboard): quick-setup wizard`.

### Task 6: Discord `/setup` command flow

**Files:**
- Create: `commands/setup.ts`, `services/setupFlow.ts`
- Modify: `shared/permissions.ts` `COMMAND_GROUPS` (`setup: "settings"`); `locales/en.json` (`setup.*`)
- Test: `tests/unit/setupFlow.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 4, `registerComponentHandler` / `parseCustomId` (`structs/componentRouter`), the permission evaluator used by other gated commands, `BOT_LOCALES` (`utils/i18n.ts`), `runWithLocale` / `i18n`.
- Produces:
  - `openSetup(interaction: ChatInputCommandInteraction<"cached"> | ButtonInteraction<"cached">): Promise<void>`, used by Task 7's welcome button.
  - Component namespace `setup`; customIds `setup:<action>:<sessionId>[:arg]`.
  - Sessions live in an in-memory `Map<sessionId, { guildId, userId, input, step, expiresAt }>`, TTL 600 000 ms, swept on access.
  - `buildSetupView(session, ctx): ContainerBuilder` (pure enough to unit test with a fake i18n).
  - `languageOptions(current: string): { value: string; label: string }[]`: at most 25 options, `"auto"` first, then the current value, then the rest in `BOT_LOCALES` order.

- [ ] **Step 1:** Write tests.
  - `languageOptions("ja")` has length ≤ 25, `[0].value === "auto"` and `[1].value === "ja"`.
  - A handler with an unknown or expired sessionId replies ephemeral with `setup.expired` and performs no write (stub the apply service and assert it was not called).
  - A handler invoked by a user ≠ session user replies `setup.notYours`.
  - A member failing the `settings` group gets `setup.adminsOnly`.
  - "Use recommended" builds input `{ preset: recommendPreset(memberCount, hasDjRole(current)), djRoleId: null, language: current.language ?? "auto", textChannel: "keep" }`.
  - Pressing Apply twice → the service is called twice, the second time reports noop, and the view says "already applied" (no error).
- [ ] **Step 2:** Run `npm test -- setupFlow`. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Ephemeral Components V2. Steps: preset buttons (recommended = Primary style) plus "Use recommended and finish" → `RoleSelectMenu` (when the preset ≠ friends; shows counts/warnings via Task 4) → language string select → `ChannelSelectMenu` (GuildText; "Keep as is" button preselected; postability re-checked on Apply) → summary (localized `setup.summary.<SummaryKey>` and `setup.warning.<SetupWarning>`) → Apply → done view with Undo.
  - `/setup` uses `setDefaultMemberPermissions(ManageGuild)` and the `settings` group check in the handler. Only the primary instance registers commands (existing behaviour).
  - `en.json` gains every `setup.*` key.
- [ ] **Step 4:** Run `npm test` and `npx tsc --noEmit`. Expected: PASS (the permissions test that checks every command is in `COMMAND_GROUPS` passes).
- [ ] **Step 5:** Commit `feat(bot): /setup quick-setup flow`.

### Task 7: Welcome button, help, command catalog, translations, changelog

**Files:**
- Modify: `services/welcome.ts` (add a `⚡` button `setup:open` to the existing action row; at most 5 buttons per row)
- Modify: `services/helpMenu.ts` (list `/setup` in the right category); `dashboard/src/data/commands.ts` and `commandDocs.ts` (`/setup` entry and doc page); `shared/changelog.ts` (a new entry appended after the last one, version = one minor above the highest version present); `locales/*.json` via the script
- Test: `tests/unit/welcome.test.ts` (new) or the existing welcome coverage; `dashboard/src/data/commandDocs.test.ts` (existing)

**Interfaces:**
- Consumes: Task 6 `openSetup`, the `setup` namespace handler (`setup:open` routes to `openSetup`, which checks the group and replies `setup.adminsOnly` ephemeral for non-admins).

- [ ] **Step 1:** Write a test: `buildWelcome("Bypass")` contains a button with customId `setup:open`, and no action row has more than 5 components.
- [ ] **Step 2:** Run `npm test -- welcome`. Expected: FAIL.
- [ ] **Step 3:** Implement the button, help entry, catalog/docs and changelog.
- [ ] **Step 4:** Run `node scripts/translateLocales.mjs --dry`, then `node scripts/translateLocales.mjs`. It reads the keys itself; never print them. Confirm `--dry` reports 0 missing afterwards.
- [ ] **Step 5:** Run `npm test`, `npx tsc --noEmit`, and `cd dashboard && npm test`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(bot): quick-setup welcome button, help and translations`.

### Task 8: Tour engine

**Files:**
- Modify: `dashboard/package.json` (add `driver.js` to `dependencies`)
- Create: `dashboard/src/components/onboarding/tours/tourState.ts`, `TourProvider.tsx`, `useTour.ts`, `TourButton.tsx`, `tours.ts` (registry), `tour.css` (fest-styled popover)
- Modify: `dashboard/src/components/fest/TopBar.tsx` (`TourButton`, "?" with the label "Tour this page", shown only when the current page has a tour); `dashboard/src/app/(dashboard)/layout.tsx` (mount `TourProvider`); `dashboard/src/components/assistant/widget.ts` + `AssistantBubble.tsx` (export `ASSISTANT_OPEN_EVENT = "bypass:assistant-open"` and open the panel on it); `lib/analytics/track.ts`; `docs/growth/TRACKING_PLAN.md`
- Test: `dashboard/src/components/onboarding/tours/tourState.test.ts`, `tours.test.ts`

**Interfaces:**
- Produces:
  - `type TourPage = "servers" | "fleet" | "player" | "permissions" | "settings" | "activity"`
  - `interface TourStep { target: string /* data-tour value */; title: string; body: string }`
  - `const TOURS: Record<TourPage, TourStep[]>`. This task fills `servers` only; Task 9 fills the rest.
  - `tourState`: `readTours(storage?): Record<TourPage, "done"> | null` (null when storage throws), `markDone(page, storage?)`, `shouldAutoStart(page, { storage, dataReady: boolean, dialogOpen: boolean }): boolean`
  - `useTour(page: TourPage, opts: { dataReady: boolean })` auto-starts per the rules and returns `{ start(): void; available: boolean }`
  - `filterVisibleSteps(steps, doc): TourStep[]` drops steps whose `[data-tour="…"]` is missing or has a zero-size rect

- [ ] **Step 1:** Write tests.
  - `shouldAutoStart`:
    - false when storage throws;
    - false when `dataReady` is false;
    - false when `dialogOpen` is true;
    - false after `markDone`;
    - true on first visit with data ready.
  - `filterVisibleSteps` drops missing and zero-size targets.
  - `tours.test.ts`: every step's `title` and `body` are non-empty, and each page has 3–6 steps (pages not yet filled are skipped until Task 9 fills them, then asserted).
  - The last step of every tour is the assistant handoff step.
- [ ] **Step 2:** Run `cd dashboard && npm test -- tourState tours`. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Dynamic `import("driver.js")` on start.
  - Esc, close and "Skip tour" all `markDone` and fire `tour_skip`; finishing fires `tour_complete`. Focus returns to the previously focused element.
  - Reduced motion disables the animation.
  - The last step's button dispatches `ASSISTANT_OPEN_EVENT`.
  - Add `data-tour` attributes on `/servers` and write the `servers` tour (3–6 steps).
- [ ] **Step 4:** Run the tests, `npx tsc --noEmit` and `npm run build`. Confirm that the landing route chunks do not include driver.js: grep the `.next` build manifest for the landing page.
- [ ] **Step 5:** Playwright in demo or dev: the `/servers` tour auto-starts once, Esc ends it, a reload does not restart it, "?" replays it, and it works at 400 px.
- [ ] **Step 6:** Commit `feat(dashboard): guided tour engine and servers tour`.

### Task 9: Tours for server pages

**Files:**
- Modify: `dashboard/src/components/onboarding/tours/tours.ts`
- Add `data-tour` attributes in: `components/fest/FleetBill.tsx` (stages, the NOW line, a set/song, stage invites), `components/fest/player/*` (deck, queue, add song, seek), `components/fest/permissions/*` (groups matrix, role picker, member check, save bar), `components/fest/settings/*` (section nav, a field with hint, save bar), `components/fest/activity/*` (daily chart, rankings, logs)
- Call `useTour(<page>, { dataReady })` in each screen component once its data is loaded.
- Test: `tours.test.ts` (now asserts all 6 pages)

- [ ] **Step 1:** Extend `tours.test.ts` to require all 6 pages with 3–6 steps each, and add a test that every `target` string appears as a `data-tour="…"` literal somewhere under `components/` (read the files with fs in the test).
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Write the tours.
  - Plain sentences.
  - The fleet tour explains stages = bots, the NOW line = now, a block = a song, and how to add another bot.
- [ ] **Step 4:** Run the tests, `npx tsc --noEmit` and `npm run build`. In demo mode, run each tour once at 1280 px and 400 px.
- [ ] **Step 5:** Commit `feat(dashboard): guided tours for every server page`.

### Task 10: Checklist, "Set up" entry points, settings help, empty states

**Files:**
- Create: `dashboard/src/components/onboarding/Checklist.tsx`, `checklist.ts`
- Modify:
  - the server home (`components/fest/FleetBill.tsx`, or its page wrapper) to render the checklist on top;
  - `components/fest/account/ServerTiles.tsx` ("Set up" badge linking to `/servers/<id>/setup` when not set up; needs `isSetUp` data from the servers listing source, so add a boolean to that payload);
  - `components/fest/settings/SettingsScreen.tsx` (slim banner while not set up);
  - `components/fest/settings/controls.tsx` (`FieldRow` gains an optional `recommended?: string` rendered as "Recommended: X");
  - `components/fest/settings/sections.tsx` (every field gets a `hint` and, where `RECOMMENDED_SETTINGS` or a model default applies, a `recommended`; each section footer gets "Reset to recommended", which changes the draft only);
  - empty states in `components/fest/player/*`, `components/fest/activity/ActivityScreen.tsx` and `components/fest/account/Setlists.tsx`;
  - `lib/analytics/track.ts` (`checklist_action`).
- Test: `dashboard/src/components/onboarding/checklist.test.ts`; extend the settings model tests if present

**Interfaces:**
- Consumes: Task 3 `GET /setup` (`setUp`, `canApply`), Task 8 `readTours`, Task 1 `RECOMMENDED_SETTINGS` and `isSetUp`, `totalSongsPlayed` from the settings/meta payload, `fleetInvites`-equivalent data already used by `StageInvites`.
- Produces: `checklistSteps(input: { setUp: boolean; songsPlayed: number; tourDone: boolean; hasFleetInvites: boolean; canApply: boolean }): { id: "added" | "setup" | "firstSong" | "tour" | "fleet"; done: boolean; optional: boolean }[]`.
  - Returns `[]` when `canApply` is false (the UI shows the one-line `/play` hint instead).
  - Hidden state lives in localStorage `bypass_checklist_hidden_v1` keyed by guild id.

- [ ] **Step 1:** Write tests.
  - `checklistSteps`: a fresh server → `added` done and the others not done; `fleet` present only when `hasFleetInvites`; all done → every `done` true (the UI auto-hides); `canApply` false → `[]`.
  - "Reset to recommended" sets the draft to `RECOMMENDED_SETTINGS` values for that section's keys and does not save.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Every settings field ends with a non-empty hint. Each empty state names one concrete action.
- [ ] **Step 4:** Run the tests, `npx tsc --noEmit` and `npm run build`. Playwright in demo: the checklist renders and hides, the badge shows on a not-set-up server tile, and the settings banner links to the wizard.
- [ ] **Step 5:** Commit `feat(dashboard): getting-started checklist, setup entry points, field help and empty states`.
