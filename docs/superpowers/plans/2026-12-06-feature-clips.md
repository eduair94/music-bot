# Feature Clips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real looping clips of the bot in the welcome, the activation nudge, `/help` and a contextual "Did you know?" tip, plus the signals to measure whether tips lead to use.

**Architecture:** A clip registry (`shared/clips.ts`) maps ids to hosted GIFs; one helper adds a Components V2 media gallery to any container and a send helper retries without media if Discord rejects it. Tip logic is pure (`services/tips/logic.ts`, unit tested); I/O lives in `services/tips/tips.ts`, `services/tips/featureUse.ts`. Feature use is recorded from slash commands and component presses in `structs/Bot.ts`.

**Tech Stack:** TypeScript, discord.js v14 Components V2 (`MediaGalleryBuilder`), ioredis, mongoose, vitest; Next.js dashboard (next-intl); ffmpeg + CDP screencast for capture.

**Spec:** `docs/superpowers/specs/2026-12-06-feature-clips-design.md`

## Global Constraints

- Clips: looping GIF, muted, 6–10 s, about 800 px wide, ≤ 4 MB; also MP4 16:9 and MP4 9:16 exports. No burned-in text.
- Served from `https://bypassmusicbot.com/media/clips/<id>.gif?v=<n>`; files in `dashboard/public/media/clips/`.
- Clip ids: `first-song`, `panel`, `lyrics`, `guess`, `radio`.
- Tip after the **3rd song of a session**; ≤ 1 per session; ≤ 1 per server every **3 days** across the fleet (Redis `SET NX EX`); each feature ≤ **2** times per server ever; deletes after **10 minutes**; never in a guess game; never pings.
- A tip and the share nudge never post in the same session.
- Skip tips when `announceNowPlaying === false` or `tips === false`.
- "Feature used" = slash command or button, within **30 days**.
- Every new string in `locales/en.json` (bot) / `dashboard/messages/en/*.json`, translated to all locales before deploy.
- No code path may depend on the clip loading; nothing may delay playback.
- Deploy: `COMPOSE_BAKE=false docker compose --profile fleet up -d --build bot bot-2 bot-3 bot-4 dashboard` on box83, then `docker image prune -f`.
- Builds/test suites on `srv`; capture in the OMEN 15 Chrome in our own window (`~/.claude/tools/cdp-own-window.mjs`), closed afterwards. Owner's account may appear; no third-party names.

## Review Focus

1. Clip URL unreachable or rejected by Discord → the welcome/nudge/tip still posts, without media (Task 2 test + send helper).
2. Player text channel where the bot cannot post → tip skipped silently, cooldown slot not spent (Task 5 test).
3. Two fleet instances reach song 3 in the same server at once → exactly one tip (Redis NX; Task 5 test with a fake Redis).
4. A member without Manage Server presses "Turn off tips" → private refusal, setting unchanged (Task 5 test).
5. Admin guild view meets `tip_shown` / `tip_followed` events → labelled as tips, not "Bot left" (Task 3 test).

---

### Task 1: Capture and compose the five clips

**Files:**
- Create: `C:/Users/Public/bypass-assets/clips/capture.mjs`, `C:/Users/Public/bypass-assets/clips/compose.mjs`
- Create: `dashboard/public/media/clips/{first-song,panel,lyrics,guess,radio}.gif`, `.mp4`, `-vertical.mp4`

**Interfaces:**
- Produces: the 15 files above; their pixel size and byte size (recorded in the commit message).

- [ ] **Step 1:** `capture.mjs <id> <seconds>`: opens/uses our own CDP window (`openOwnWindow`), runs `Page.startScreencast` (jpeg, quality 90, maxWidth 1600), writes `raw/<id>/<frameNo>.jpg` plus `raw/<id>/frames.txt` (ffconcat with per-frame durations from screencast timestamps), stops after `<seconds>`.
- [ ] **Step 2:** `compose.mjs <id> --crop x,y,w,h [--vcrop x,y,w,h]`: from `frames.txt` → `<id>.gif` (crop, scale to width 800, fps 12, `palettegen`/`paletteuse` with `dither=bayer`, infinite loop), `<id>.mp4` (1280x720 letterboxed, libx264 crf 24, yuv420p, no audio), `<id>-vertical.mp4` (1080x1920, vcrop scaled to width 1000, padded with `#0f0d0b`). Prints size and duration of each output; exits 1 if a GIF > 4 MB or duration outside 6–10 s.
- [ ] **Step 3:** In the private test server (owner's session, Discord UI in English), capture each take: `first-song` (type `/play`, pick autocomplete, panel appears), `panel` (pause, skip, loop, volume), `lyrics` (🎤 → live lyrics advancing), `guess` (`/guess start`, owner answers, score), `radio` (`/radio` with a prompt, songs start). Join voice by clicking the channel inside the SPA; type commands in the textbox, Enter twice.
- [ ] **Step 4:** Compose all five; Read two frames of each GIF to check no third-party names/avatars and the UI is legible.
- [ ] **Step 5:** Run `node compose.mjs` checks: every GIF ≤ 4 MB and 6–10 s. Expected: five "ok" lines.
- [ ] **Step 6: Commit**

```bash
git add dashboard/public/media/clips
git commit -m "feat(clips): five real captures of the bot for welcome, help and tips"
```

### Task 2: Clip registry, media helper, welcome, activation nudge, /help

**Files:**
- Create: `shared/clips.ts`, `services/clipMedia.ts`
- Modify: `services/welcome.ts` (`buildWelcome`, `sendWelcome`), `services/growth/activation.ts` (`buildActivationNudge`, send), `services/helpMenu.ts` (`buildHelp`)
- Modify: `locales/en.json` (`clips.firstSong`, `clips.panel`, `clips.lyrics`, `clips.guess`, `clips.radio`)
- Test: `tests/unit/clips.test.ts`, extend `tests/unit/welcome.test.ts`, `tests/unit/growthActivation.test.ts`

**Interfaces:**
- Produces:
  - `type ClipId = "first-song" | "panel" | "lyrics" | "guess" | "radio"`
  - `type TipFeature = "lyrics" | "radio" | "guess" | "panel"`
  - `CLIPS: Record<ClipId, { version: number; feature: TipFeature | null; captionKey: string }>` (`first-song` feature null)
  - `clipUrl(id: ClipId): string` → `${SITE_URL}/media/clips/${id}.gif?v=${version}`
  - `clipForFeature(f: TipFeature): ClipId`
  - `addClip(container: ContainerBuilder, id: ClipId): ContainerBuilder` (media gallery item, `description` = translated caption)
  - `sendWithClipFallback(channel, build: (withClip: boolean) => ContainerBuilder, extra?: object): Promise<Message>` — sends `build(true)`; on `DiscordAPIError` code 50035 resends `build(false)`; other errors rethrow.
  - Builders gain a trailing option `withClip = true`: `buildWelcome(botName, options, withClip)`, `buildActivationNudge(withClip)`, `buildHelp(botName, category, withClip)`.

- [ ] **Step 1: Write the failing tests**

```ts
// clips.test.ts
it("versions every clip URL on the site host", () => {
  for (const id of Object.keys(CLIPS) as ClipId[]) expect(clipUrl(id)).toMatch(new RegExp(`^${SITE_URL}/media/clips/${id}\\.gif\\?v=\\d+$`));
});
it("maps each tip feature to its clip", () => {
  expect(clipForFeature("lyrics")).toBe("lyrics"); expect(clipForFeature("panel")).toBe("panel");
});
it("every caption key exists in en.json", () => { for (const c of Object.values(CLIPS)) expect(getPath(en, c.captionKey)).toBeTypeOf("string"); });
it("sendWithClipFallback resends without media on 50035", async () => { /* fake channel: first send rejects {code:50035}, second resolves; expect build called with true then false */ });
it("sendWithClipFallback rethrows other errors", async () => { /* code 50013 → rejects, build called once */ });
// welcome.test.ts
it("shows the first-song clip under the body", () => {
  const json = buildWelcome("Bypass").toJSON() as any;
  const gallery = json.components.find((c: any) => c.type === 12);
  expect(gallery.items[0].media.url).toBe(clipUrl("first-song"));
});
it("has no media gallery when withClip is false", () => { expect((buildWelcome("Bypass", {}, false).toJSON() as any).components.some((c: any) => c.type === 12)).toBe(false); });
it("help shows the category clip, not on the overview", () => {
  // music → first-song, queue → panel, info → lyrics, other → guess; overview and other categories: none
});
// growthActivation.test.ts
it("activation nudge carries the first-song clip", () => { /* type 12 with clipUrl("first-song") */ });
```

- [ ] **Step 2:** `npx vitest run tests/unit/clips.test.ts tests/unit/welcome.test.ts tests/unit/growthActivation.test.ts` → FAIL (missing module / no gallery).
- [ ] **Step 3:** Implement `shared/clips.ts`, `services/clipMedia.ts`; add the gallery right after the body text in welcome and activation nudge, above the command list in help categories; switch `sendWelcome` and the activation send to `sendWithClipFallback`. Captions (English, final copy may be polished): firstSong "This is all it takes: /play and a song name.", panel "Pause, skip, loop and volume right on the player.", lyrics "Lyrics that follow the song, line by line.", guess "Guess the song with your friends.", radio "Tell the AI radio a vibe and it keeps the music going."
- [ ] **Step 4:** Same vitest command → PASS; `npx tsc --noEmit -p .` → no errors.
- [ ] **Step 5: Commit** `feat(clips): clip registry; clips in welcome, activation nudge and /help`

### Task 3: Feature-use signal and tip events

**Files:**
- Create: `services/tips/featureUse.ts`
- Modify: `structs/Bot.ts` (after a successful command's `commandEvent`; after `getComponentHandler` resolves), `shared/types/index.ts` (`GuildEventType` += `"tip_shown" | "tip_followed"`; `GuildBotEvent.feature?: string`; `IBotEventRecord.feature?: string`), `models/BotEvent.ts` (`feature: String`), `services/telemetry/events.ts` (`guildEvent` accepts `feature`), `dashboard/src/lib/models/BotEvent.ts`, `dashboard/src/app/api/admin/guilds/[guildId]/route.ts` (`summarize`)
- Test: `tests/unit/featureUse.test.ts`, extend `tests/unit/telemetry.test.ts`

**Interfaces:**
- Consumes: `TipFeature` (Task 2).
- Produces:
  - `featureForCommand(name: string): TipFeature | null` — `lyrics`→lyrics, `radio`→radio, `guess`→guess
  - `featureForComponent(customId: string): TipFeature | null` — `player:lyrics`, `lyrics:*`→lyrics; other `player:*`→panel; `guess:*`→guess
  - `noteFeatureUse(guildId: string, feature: TipFeature, now?: number): Promise<void>` — `HSET features:<guildId> <feature> <ms>`; if `GETDEL tips:pending:<guildId>:<feature>` returned a value, records `guildEvent({ event: "tip_followed", feature })`. Fire-and-forget, 2 s timeout, never throws.
  - `readFeatureUse(guildId: string): Promise<Partial<Record<TipFeature, number>>>`
  - Redis keys: `features:<guildId>` (hash, no TTL), `tips:pending:<guildId>:<feature>` (set by Task 5, EX 7 d).

- [ ] **Step 1: Write the failing tests** — mapping table for both functions (including `player:skip`→panel, `player:lyrics`→lyrics, `help:open`→null, `queue:next`→null, `play`→null); `noteFeatureUse` with a fake Redis: writes the hash; records `tip_followed` only when the pending key existed, then the key is gone; `guildEvent({event:"tip_shown", feature:"lyrics"})` keeps `feature`; `summarize` (export it) labels tip events "Tip shown: lyrics" / "Tip followed: lyrics".
- [ ] **Step 2:** `npx vitest run tests/unit/featureUse.test.ts tests/unit/telemetry.test.ts` → FAIL.
- [ ] **Step 3:** Implement; in `Bot.ts` call `void noteFeatureUse(...)` only with a guild id and a non-null feature.
- [ ] **Step 4:** Same command → PASS; root and dashboard `tsc --noEmit` clean (dashboard on `srv`).
- [ ] **Step 5: Commit** `feat(telemetry): record feature use from commands and buttons; tip events`

### Task 4: Tip rules (pure)

**Files:**
- Create: `services/tips/logic.ts`
- Test: `tests/unit/tipsLogic.test.ts`

**Interfaces:**
- Consumes: `TipFeature`.
- Produces:
  - `TIP_SONG = 3`, `TIP_COOLDOWN_S = 3 * 86400`, `TIP_MAX_PER_FEATURE = 2`, `TIP_TTL_MS = 10 * 60 * 1000`, `FEATURE_FRESH_MS = 30 * 86_400_000`, `TIP_PENDING_S = 7 * 86400`
  - `TIP_ORDER: TipFeature[] = ["lyrics", "radio", "guess", "panel"]`
  - `tipCooldownKey(guildId) = "tips:cooldown:<id>"`, `tipCountKey(guildId) = "tips:count:<id>"`, `tipPendingKey(guildId, f) = "tips:pending:<id>:<f>"`
  - `tipEligible(p: { sessionTrack: number; guessGame: boolean; announceNowPlaying: boolean; tipsSetting: boolean | undefined; sessionPosted: boolean }): boolean` — true only when `sessionTrack === TIP_SONG`, not guess game, announce on, `tipsSetting !== false`, nothing posted this session.
  - `pickTipFeature(p: { lastUsed: Partial<Record<TipFeature, number>>; shown: Partial<Record<TipFeature, number>>; now: number }): TipFeature | null` — first in `TIP_ORDER` with `(now - lastUsed) > FEATURE_FRESH_MS` (or never used) and `shown < TIP_MAX_PER_FEATURE`.

- [ ] **Step 1: Write the failing tests** — `tipEligible`: song 2 and 4 false, 3 true; each blocker false (`guessGame`, `announceNowPlaying:false`, `tipsSetting:false`, `sessionPosted:true`); `tipsSetting: undefined` true. `pickTipFeature`: nothing used → "lyrics"; lyrics used 1 day ago → "radio"; lyrics used 31 days ago → "lyrics"; lyrics shown twice → skips it; all used recently → null.
- [ ] **Step 2:** `npx vitest run tests/unit/tipsLogic.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(tips): pure tip eligibility and feature choice`

### Task 5: Tip card, posting, off switch, one post per session

**Files:**
- Create: `services/tips/tips.ts`
- Modify: `services/growth/nudge.ts` (session post flag), `services/discordPlayer.ts` (`playerStart` → `void maybeTip(queue)` after `countSessionTrack`), `locales/en.json` (`tips.title`, `tips.body.<feature>`, `tips.off`, `tips.offDone`, `tips.offNoPermission`)
- Test: `tests/unit/tips.test.ts`, extend `tests/unit/growthBot.test.ts`

**Interfaces:**
- Consumes: Task 2 `addClip`, `sendWithClipFallback`, `clipForFeature`; Task 3 `readFeatureUse`, `guildEvent`; Task 4 everything; `GuildSettingsService.getSettings/updateSettings`.
- Produces:
  - nudge.ts: `sessionTrackCount(guildId): number`, `claimSessionPost(guildId): boolean` (false if already claimed this session; cleared by `endSession` and at the end of `maybeShareNudge`); `maybeShareNudge` returns early when `claimSessionPost` is false.
  - tips.ts: `buildTip(feature: TipFeature, withClip?: boolean): ContainerBuilder` (title, body with the feature's command mention, clip, button `tips:off`); `maybeTip(queue: GuildQueue, deps?: TipDeps): Promise<boolean>` (deps injectable for tests: redis, settings, now, channel resolver); component handler `"tips"` for `tips:off`.
  - Order inside `maybeTip`: eligibility (incl. settings) → pick feature (`readFeatureUse` + `HGETALL tips:count`) → writable channel → `SET tips:cooldown NX EX` → `claimSessionPost` → send via `sendWithClipFallback` → `HINCRBY tips:count`, `SET tips:pending EX TIP_PENDING_S`, `guildEvent tip_shown`, delete after `TIP_TTL_MS`. Each Redis call wrapped in `withTimeout(…, 2000, fallback)`.

- [ ] **Step 1: Write the failing tests** (fake Redis with real NX semantics, fake channel):
  - posts once at song 3 and records `tip_shown` + pending key + count 1;
  - two concurrent `maybeTip` for the same guild (two instances) → one send;
  - channel without send permission → no send and `tips:cooldown` not set;
  - `announceNowPlaying:false` or `tips:false` → no send;
  - after a tip, `maybeShareNudge` posts nothing that session; after `endSession` the flag resets;
  - `tips:off` from a member without ManageGuild → ephemeral `tips.offNoPermission`, `updateSettings` not called; with ManageGuild → `updateSettings(guildId, { tips: false })` and ephemeral `tips.offDone`;
  - `buildTip` never has more than 5 buttons in a row and has no `allowed_mentions` pings.
- [ ] **Step 2:** `npx vitest run tests/unit/tips.test.ts tests/unit/growthBot.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(tips): "Did you know?" card at the 3rd song, once per session`

### Task 6: `tips` setting (bot + dashboard)

**Files:**
- Modify: `shared/types/index.ts` (`IGuildSettings.tips?: boolean`), `models/GuildSettings.ts` (`tips: { type: Boolean, default: true }`), `commands/settings.ts` (behavior subcommand: boolean option `tips`), `commands/settings/configHandler.ts` (`handleBehavior` reads/writes `tips`, shows it in the current values), `commands/settings/viewHandler.ts` (line `tips`), `dashboard/src/lib/models/GuildSettings.ts`, `dashboard/src/lib/settings-schema.ts` (`tips: bool`), `dashboard/src/components/fest/settings/sections.tsx` (a `Switch` in `LookFields`, the section for how bot messages look), `locales/en.json` (`settings.behavior.optionTips`, `settings.behavior.tipsSet`, `settings.labels.tips`), `dashboard/messages/en/settings.json` (`look.tips.label`, `look.tips.hint`)
- Test: extend `tests/unit/settings*.test.ts` if present, else `tests/unit/tips.test.ts`; `dashboard` settings-schema test

**Interfaces:**
- Produces: `settings.tips` (undefined treated as on everywhere).

- [ ] **Step 1: Write the failing tests** — schema accepts `{ tips: false }` and rejects `{ tips: "no" }`; `handleBehavior` with `tips:false` calls `updateSettings(guildId, { tips: false })`; `commandLanguage.test.ts` still green with the new option.
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Root vitest + `tsc`; dashboard `tsc` + vitest on `srv` → PASS.
- [ ] **Step 5: Commit** `feat(settings): tips on/off in /settings and the dashboard`

### Task 7: Weekly digest lines

**Files:**
- Modify: `services/growth/digest.ts` (`GrowthDigestInput.tips`, `WeekStats.leftWithinHour`, `collectDigestInput`, `buildGrowthDigest`)
- Test: `tests/unit/growthDigest.test.ts`

**Interfaces:**
- Produces: `GrowthDigestInput.tips?: { shown: number; followed: number } | null` (counted from `botevents` guild `tip_shown`/`tip_followed` in the week); `WeekStats.leftWithinHour: number` (acquisitions with `leftAt - joinedAt < 1 h`, joined in the week); fields "Tips → feature used" (`followed / shown`, `—` when 0 shown) and "Left within 1 h" with `formatDelta` vs previous week.

- [ ] **Step 1: Write the failing tests** — 4 shown / 1 followed → field value `1/4 (25%)`; 0 shown → `—`; `tips: null` → no field; two joins, one left after 20 min → `leftWithinHour` 1.
- [ ] **Step 2:** `npx vitest run tests/unit/growthDigest.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(growth): digest shows tip follow-through and early leaves`

### Task 8: Translations, full verification, deploy, live check

**Files:**
- Modify: `locales/*.json` (27), `dashboard/messages/*/settings.json`

- [ ] **Step 1:** Run `node scripts/translateLocales.mjs` (bot) and the dashboard messages translation flow; check no locale is missing a new key (`npx vitest run tests/unit` includes the locale-completeness tests).
- [ ] **Step 2:** Full suites on `srv`: root `npx vitest run` and `npx tsc --noEmit -p .`; dashboard `npx tsc --noEmit -p .`, `npx vitest run`, `npm run build`. Expected: all green, exit 0.
- [ ] **Step 3:** Push `music`; on box83 `git pull`, check no active players (`bot:status*` queues all 0), deploy (Global Constraints), `docker image prune -f`.
- [ ] **Step 4:** Live: `curl -sI https://bypassmusicbot.com/media/clips/<id>.gif?v=1` → 200 `image/gif` for all five; in the test server: `/help` music/queue/info/other show their clips; send a welcome to the test channel with a one-off script (`sendWelcome(guild)`) and see the clip; play 3 songs and see one tip, press "Turn off tips", confirm `tips:false` in Mongo, re-enable.
- [ ] **Step 5:** Record outcome in memory (`first-session-churn.md`), close the OMEN window.
