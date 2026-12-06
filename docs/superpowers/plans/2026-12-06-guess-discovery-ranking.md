# Guess the song: discovery + server ranking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/guess` discoverable (panel button at queue end, Play again, welcome/help lines) and add a persistent per-server ranking (`/guess leaderboard`, winner's monthly rank on the final card), measuring where games start.

**Architecture:** One start path: `startGame` accepts slash and button interactions plus a `source`. Server rules (blacklist, allowed channels, disabled commands) move out of `Bot.guildGate` into `utils/serverRules.ts` so slash commands and the new buttons share them. Ranking = pure rules in `services/guessLogic.ts`, a mongoose model `models/GuessScore.ts`, and data access in `services/guessRanking.ts`; written once in `endGame`. Game starts are a new telemetry kind `game`, so command counts in `/admin` don't move.

**Tech Stack:** TypeScript, discord.js v14 (Components V2), discord-player, mongoose, vitest (`npm test` = `vitest run --dir tests/unit`).

**Spec:** `docs/superpowers/specs/2026-12-06-guess-discovery-ranking-design.md`

## Global Constraints

- Never post unprompted; never ping: every send/edit/reply with user mentions uses `allowedMentions: { parse: [] }` (`NO_MENTIONS` in guessGame.ts).
- Default button game: 5 rounds (`DEFAULT_ROUNDS`), genre `top`.
- Panel button only on `PlayerPanelService.end(queue, "ended")`; that frozen panel lives 10 min (`10 * 60 * 1000`) when it carries the button, other frozen states keep `FROZEN_PANEL_TTL_MS` (3 min).
- Play again only when the game ended with reason `finished` or `stopped`.
- Neither button is shown when `guess` is in the server's `disabledCommands`.
- Ranking periods: calendar month `YYYY-MM` in UTC, and `all`. Written once per game, only for players with points; `games` +1 per scoring player; `wins` +1 to the top player only when reason is `finished`.
- Ranking order: points desc, correct desc, earliest `updatedAt` first.
- A ranking write or read never blocks the end of a game: wrap with `withTimeout` (services/growth/logic.ts), 3000 ms, fallback `null`.
- Game-start telemetry: one record per game that actually began (intro posted), `source` ∈ `command | panel | again`. Refused presses are not starts.
- New strings only in `locales/en.json`; other locales via `node scripts/translateLocales.mjs` (never hand-edit them).
- Reuse existing helpers (`rankScores`, `MEDALS`, score line format) — no duplicated rendering.
- Spec deviation: `expectedCommands.json` is a competitor command catalog, not ours; leave it alone. Site docs to update are `dashboard/src/data/commands.ts` and `dashboard/src/data/commandDocs.ts`.

## Review Focus

1. Mongo down or slow at game end → final card still posts, without the rank line (Task 4 test: `recordGame` rejecting still yields a final card).
2. Play again pressed after a restart or while another game runs → starts fresh or answers "already running"; never "this game is over" (Task 3 test: `guessplay:again:80s:7` parses without a game id).
3. Tampered/old custom id (`guessplay:again:jazz:99`) → falls back to `top` and clamps rounds to 3–15 (Task 3 test).
4. Button pressed by a blacklisted user or in a non-allowed channel → private refusal, no game (Task 1 tests on `serverRuleRefusal`, wired in Task 3).
5. Player with 0 points (only wrong answers) → no ranking row, `games` not incremented (Task 2 test on `rankingUpdates`).

---

### Task 1: Shared server rules

**Files:**
- Create: `utils/serverRules.ts`
- Modify: `structs/Bot.ts:639-659` (`guildGate` uses the helper for its first three checks)
- Test: `tests/unit/serverRules.test.ts`

**Interfaces:**
- Produces:
  - `type ServerRuleCode = "blacklisted" | "channelNotAllowed" | "commandDisabled"`
  - `interface ServerRuleSubject { userId: string; isManager: boolean; channelId: string | null; parentId: string | null }`
  - `serverRuleRefusal(settings: Pick<IGuildSettings, "blacklistedUsers" | "allowedTextChannels" | "disabledCommands">, subject: ServerRuleSubject, commandName: string): ServerRuleCode | null` (pure)
  - `serverRuleMessage(interaction: RepliableInteraction<"cached">, commandName: string): Promise<string | null>` — loads settings, builds the subject (thread → parent id), maps codes to the existing strings `router.blacklisted` (`❌`), `router.channelNotAllowed` (`❌`), `router.commandDisabled` (`🚫`, `{ name }`).
  - `isCommandDisabled(guildId: string, commandName: string): Promise<boolean>` — false when settings can't load.

- [ ] **Step 1: Write failing tests** in `tests/unit/serverRules.test.ts`:

```ts
const base = { blacklistedUsers: [], allowedTextChannels: [], disabledCommands: [] };
const member = { userId: "u1", isManager: false, channelId: "c1", parentId: null };
it("blacklist wins, even for managers", () =>
  expect(serverRuleRefusal({ ...base, blacklistedUsers: ["u1"] }, { ...member, isManager: true }, "guess")).toBe("blacklisted"));
it("refuses outside allowed channels", () =>
  expect(serverRuleRefusal({ ...base, allowedTextChannels: ["c9"] }, member, "guess")).toBe("channelNotAllowed"));
it("a thread inherits its parent's permission", () =>
  expect(serverRuleRefusal({ ...base, allowedTextChannels: ["c9"] }, { ...member, channelId: "t1", parentId: "c9" }, "guess")).toBeNull());
it("refuses a disabled command", () =>
  expect(serverRuleRefusal({ ...base, disabledCommands: ["guess"] }, member, "guess")).toBe("commandDisabled"));
it("managers skip channel and disabled rules", () =>
  expect(serverRuleRefusal({ ...base, allowedTextChannels: ["c9"], disabledCommands: ["guess"] }, { ...member, isManager: true }, "guess")).toBeNull());
it("no rules, no refusal", () => expect(serverRuleRefusal(base, member, "guess")).toBeNull());
```

- [ ] **Step 2:** `npx vitest run tests/unit/serverRules.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement `utils/serverRules.ts`; replace the blacklist / allowed-channel / disabled-command block of `guildGate` with `const refused = await serverRuleMessage(interaction, name); if (refused) return refused;` (keep the game-blocked, forward and `commandGate` checks after it unchanged).
- [ ] **Step 4:** `npm test` → all PASS; `npx tsc --noEmit -p .` → no errors.
- [ ] **Step 5:** Commit `refactor(router): share server rules with component handlers`.

---

### Task 2: Ranking rules, model and data access

**Files:**
- Modify: `services/guessLogic.ts` (append pure helpers)
- Create: `models/GuessScore.ts`, `services/guessRanking.ts`
- Test: `tests/unit/guessLogic.test.ts` (append), `tests/unit/guessRanking.test.ts` (mock `../../models/GuessScore` with `vi.mock`, like `tests/unit/patreonBenefits.test.ts`)

**Interfaces:**
- Produces (guessLogic.ts):
  - `monthKey(date: Date): string` → UTC `"YYYY-MM"`
  - `interface RankingUpdate { userId: string; points: number; correct: number; games: 1; wins: 0 | 1 }`
  - `rankingUpdates(scores: ReadonlyMap<string, ScoreEntry>, finished: boolean): RankingUpdate[]` — skips `points <= 0`; `wins: 1` only for `rankScores(scores)[0]` when `finished`.
- Produces (models/GuessScore.ts): `IGuessScore { guildId; userId; period; points; correct; games; wins; updatedAt: Date }`, collection `guessscores`, `timestamps: { createdAt: false, updatedAt: true }`, unique index `{ guildId: 1, period: 1, userId: 1 }`, index `{ guildId: 1, period: 1, points: -1, correct: -1 }`. Export `GuessScore` in the `models.X || model(...)` style of `models/Vote.ts`.
- Produces (services/guessRanking.ts):
  - `type GuessPeriod = "month" | "all"`
  - `periodKey(period: GuessPeriod, now?: Date): string` → `"all"` or `monthKey(now)`
  - `interface RankRow { userId: string; points: number; correct: number; games: number; wins: number }`
  - `recordGame(guildId: string, updates: RankingUpdate[], now?: Date): Promise<void>` — one `bulkWrite` of `updateOne` upserts with `$inc` for both the month key and `"all"`; no-op for `[]`.
  - `topScores(guildId: string, period: GuessPeriod, limit?: number /* 10 */): Promise<RankRow[]>` — sort `{ points: -1, correct: -1, updatedAt: 1 }`, lean.
  - `rankOf(guildId: string, period: GuessPeriod, userId: string): Promise<(RankRow & { rank: number }) | null>` — rank = 1 + count of rows with more points, or equal points and more correct.

- [ ] **Step 1: Failing tests.** guessLogic: `monthKey(new Date("2026-12-31T23:59:59Z")) === "2026-12"`, `monthKey(new Date("2027-01-01T00:00:00Z")) === "2027-01"`; `rankingUpdates(new Map([["a",{points:180,correct:2}],["b",{points:90,correct:1}],["c",{points:0,correct:0}]]), true)` → `[{userId:"a",points:180,correct:2,games:1,wins:1},{userId:"b",points:90,correct:1,games:1,wins:0}]`; same map with `finished=false` → every `wins` is 0; empty map → `[]`. guessRanking: `recordGame("g", updates, new Date("2026-12-06Z"))` calls `bulkWrite` once with 4 ops whose filters are `{guildId:"g",period:"2026-12",userId:"a"}` / `period:"all"` and `upsert: true`; `recordGame("g", [])` never calls `bulkWrite`; `rankOf` returns `null` when `findOne` resolves null and `rank: 3` when `countDocuments` resolves 2.
- [ ] **Step 2:** `npx vitest run tests/unit/guessLogic.test.ts tests/unit/guessRanking.test.ts` → FAIL.
- [ ] **Step 3:** Implement the three files.
- [ ] **Step 4:** Tests PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(guess): persistent server ranking store`.

---

### Task 3: One start path for command and buttons + start telemetry

**Files:**
- Modify: `services/guessGame.ts` (`startGame`, new `guessplay` handler), `commands/guess.ts` (pass `"command"`)
- Modify: `shared/types/index.ts` (`BotEventKind` += `"game"`, new `GameBotEvent`, union, `IBotEventRecord.source?`/`game?`/`rounds?`/`genre?`), `models/BotEvent.ts` (enum += `"game"`, fields `source`, `game`, `rounds`, `genre`), `services/telemetry/events.ts` (`gameEvent`)
- Test: `tests/unit/guessButtons.test.ts`

**Interfaces:**
- Consumes: `serverRuleMessage` (Task 1).
- Produces:
  - `type GameSource = "command" | "panel" | "again"`
  - `type GuessStartInteraction = ChatInputCommandInteraction<"cached"> | ButtonInteraction<"cached">`
  - `startGame(interaction: GuessStartInteraction, rounds: number, genre: GenreKey, source: GameSource): Promise<unknown>` — same checks as today; for a button the intro is a new message (`deferReply()` then `editReply`), the panel/final card stay.
  - Custom ids (namespace `guessplay`, separate from the running game's `guess:`): `guessplay:panel`, `guessplay:again:<genre>:<rounds>`.
  - `parsePlayCustomId(args: string[]): { source: "panel" | "again"; genre: GenreKey; rounds: number } | null` (exported, pure) — unknown genre → `"top"`; rounds clamped to `MIN_ROUNDS..MAX_ROUNDS`, non-numeric → `DEFAULT_ROUNDS`; unknown first arg → `null`.
  - `GameBotEvent { kind: "game"; ts: Date; guildId: string; userId: string; game: "guess"; event: "start"; source: GameSource; rounds: number; genre: string }`; `gameEvent(p: Omit<GameBotEvent, "kind" | "ts" | "game" | "event">): GameBotEvent`.

- [ ] **Step 1: Failing tests** in `tests/unit/guessButtons.test.ts`:

```ts
expect(parsePlayCustomId(["panel"])).toEqual({ source: "panel", genre: "top", rounds: 5 });
expect(parsePlayCustomId(["again", "80s", "7"])).toEqual({ source: "again", genre: "80s", rounds: 7 });
expect(parsePlayCustomId(["again", "jazz", "99"])).toEqual({ source: "again", genre: "top", rounds: 15 });
expect(parsePlayCustomId(["again", "rock", "x"])).toEqual({ source: "again", genre: "rock", rounds: 5 });
expect(parsePlayCustomId(["nope"])).toBeNull();
expect(gameEvent({ guildId: "g", userId: "u", source: "panel", rounds: 5, genre: "top" })).toMatchObject({ kind: "game", game: "guess", event: "start", source: "panel" });
```

- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Handler `registerComponentHandler("guessplay", ...)`: ignore non-buttons / non-cached; `serverRuleMessage(interaction, "guess")` → ephemeral refusal; `parsePlayCustomId` null → ephemeral `guess.gameOver`; else `startGame(interaction, rounds, genre, source)`. In `startGame`, right after `games.set(...)`, `TelemetryService.getInstance().record(gameEvent({...}))`. Check nothing switches exhaustively on `BotEvent["kind"]` without a default (`npx tsc` will flag it); `recordUsageEvent` ignores `game` (falls to its `else return`).
- [ ] **Step 4:** `npm test` PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(guess): start games from buttons, record where games start`.

---

### Task 4: Ranking write at game end + final card (rank line, Play again)

**Files:**
- Modify: `services/guessGame.ts` (`endGame`, `renderFinal`, `scoreLines`)
- Test: `tests/unit/guessFinal.test.ts`

**Interfaces:**
- Consumes: `rankingUpdates` (Task 2), `recordGame`, `rankOf` (Task 2), `isCommandDisabled` (Task 1), custom id format (Task 3).
- Produces:
  - `formatScoreLines(entries: Array<{ userId: string; points: number; correct: number }>, startRank?: number /* 1 */): string[]` (exported) — medal for ranks 1–3 else `` `n.` ``, text `guess.scoreLine`. `scoreLines(game, limit)` and Task 5 both use it.
  - `playAgainButton(reason: EndReason, genre: GenreKey, rounds: number): ButtonBuilder | null` (exported) — non-null only for `finished` | `stopped`; id `guessplay:again:<genre>:<rounds>`, emoji 🔁, label `guess.playAgainButton`, style Primary.
  - `renderFinal(game, reason, by?, extras?: { winnerRank?: number | null; offerAgain?: boolean })`.
- Flow in `endGame`, before posting the final card: `const updates = rankingUpdates(game.scores, reason === "finished")`; if non-empty, `winnerRank = await withTimeout(recordGame(...).then(() => rankOf(guildId, "month", ranked[0].userId)).then(r => r?.rank ?? null), 3000, null)` with a `.catch` → log `[GuessGame] Ranking write failed:` and `null`. `offerAgain = !(await withTimeout(isCommandDisabled(guildId, "guess"), 1500, true))` (lookup failure hides the button, same as Task 6).
- New en strings: `guess.playAgainButton` "Play again", `guess.winnerRank` "🏅 {user} is #{rank} this month in this server".

- [ ] **Step 1: Failing tests:** `playAgainButton("finished","80s",7)?.toJSON()` has `custom_id: "guessplay:again:80s:7"`; `playAgainButton("stopped", ...)` non-null; `"empty" | "music" | "disconnected" | "error"` → null. `formatScoreLines([{userId:"a",points:180,correct:2},{userId:"b",points:90,correct:1},{userId:"c",points:60,correct:1},{userId:"d",points:50,correct:1}])` starts with 🥇, 🥈, 🥉 then `` `4.` ``; `formatScoreLines([...one entry], 11)[0]` starts with `` `11.` ``.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; final card shows the rank line under the winner line when `winnerRank` is a number, and an action row with the Play again button when `offerAgain` and `playAgainButton(...)` is non-null.
- [ ] **Step 4:** `npm test` PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(guess): save scores to the server ranking, offer play again`.

---

### Task 5: `/guess leaderboard`

**Files:**
- Modify: `commands/guess.ts` (subcommand `leaderboard`, option `period` choices `month` | `all`, default `month`)
- Modify: `services/guessGame.ts` (export `showLeaderboard`, `buildLeaderboard`)
- Test: `tests/unit/guessLeaderboard.test.ts`

**Interfaces:**
- Consumes: `topScores`, `rankOf`, `GuessPeriod` (Task 2); `formatScoreLines` (Task 4).
- Produces:
  - `buildLeaderboard(rows: RankRow[], period: GuessPeriod, caller: (RankRow & { rank: number }) | null, callerId: string): ContainerBuilder` (pure) — title `guess.leaderboardTitle` with `{ period }` = `guess.period.month|all`; top 10 via `formatScoreLines`; when caller exists and `caller.rank > rows.length`, an extra line `guess.yourRank` `{ rank, points }`; empty rows → `guess.leaderboardEmpty` with `{ command: mention("guess","start") }`.
  - `showLeaderboard(interaction: ChatInputCommandInteraction<"cached">, period: GuessPeriod): Promise<unknown>` — public reply, `NO_MENTIONS`, V2; reads through `withTimeout(..., 3000, null)`; null → ephemeral `guess.leaderboardUnavailable`.
- New en strings: `guess.leaderboardDescription` "Show this server's guess-the-song ranking", `guess.optionPeriod` "Which ranking to show", `guess.period.month` "This month", `guess.period.all` "All time", `guess.leaderboardTitle` "🏆 Guess the song ranking · {period}", `guess.leaderboardEmpty` "Nobody has scored yet. Start a game with {command}.", `guess.yourRank` "You: #{rank} · {points} pts", `guess.leaderboardUnavailable` "The ranking isn't available right now. Try again in a minute.". Choice names use `name_localizations: descriptionLocalizations(...)` like the genre option.

- [ ] **Step 1: Failing tests** on `buildLeaderboard` (JSON text content): 12 rows → only 10 score lines; caller rank 14 → contains "#14"; caller rank 2 → no `yourRank` line; `[]` → contains the empty text; `period: "all"` → title contains `en.guess.period.all`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; `execute` routes `leaderboard` to `showLeaderboard`.
- [ ] **Step 4:** `npm test` PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(guess): /guess leaderboard`.

---

### Task 6: Discovery surfaces — panel button, welcome tip, help hint

**Files:**
- Modify: `services/playerPanel.ts` (`end()`, new exported builder, TTL constant)
- Modify: `services/welcome.ts` (`buildWelcome` tips), `services/helpMenu.ts` (overview hint)
- Test: `tests/unit/welcome.test.ts` (append), `tests/unit/endedPanel.test.ts`

**Interfaces:**
- Consumes: `isCommandDisabled` (Task 1); `guessplay:panel` (Task 3).
- Produces:
  - `buildEndedPanel(text: string, offerGame: boolean): ContainerBuilder` (exported from playerPanel.ts) — same look as `finalContainer(text)`; when `offerGame`, an action row with one button `guessplay:panel`, emoji 🎮, label `guess.panelButton`, style Success. `finalContainer` stays for other states.
  - `FROZEN_PANEL_WITH_GAME_TTL_MS = 10 * 60 * 1000`.
- `end()`: only for `reason === "ended"`, `offerGame = commands.has("guess") && !(await withTimeout(isCommandDisabled(guildId,"guess"), 1500, true))`; delete timer uses the 10-min TTL when `offerGame`.
- Welcome: one extra tip line `-# ${i18n.__mf("welcome.guessTip", { command: mention("guess", "start") })}` after the existing tips. Help overview: `-# ${i18n.__mf("guess.helpHint", { command: mention("guess","start") })}` when `commands.has("guess")`, next to the feedback hint.
- New en strings: `guess.panelButton` "Guess the song", `welcome.guessTip` "🎮 {command} plays guess the song with everyone in your voice channel", `guess.helpHint` "🎮 Up for a game? {command} plays guess the song with your voice channel".

- [ ] **Step 1: Failing tests:** `buildEndedPanel("x", true)` JSON has one button `custom_id: "guessplay:panel"`; `buildEndedPanel("x", false)` has no action row; `buildWelcome("Bypass")` text contains `en.welcome.guessTip`'s fixed part ("guess the song"); still ≤ 5 buttons per row (existing test).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5:** Commit `feat(guess): offer the game at queue end, in welcome and help`.

---

### Task 7: Translations, site docs, release

**Files:**
- Modify: `locales/*.json` (generated), `dashboard/src/data/commands.ts`, `dashboard/src/data/commandDocs.ts`, `UPDATES.md`

- [ ] **Step 1:** `node scripts/translateLocales.mjs --dry` → lists only the new keys; then `node scripts/translateLocales.mjs` → every locale gains them, no placeholder warnings.
- [ ] **Step 2:** App Directory word check: print the new `guess.leaderboardDescription`, `guess.optionPeriod`, `guess.period.*` values for all locales and read them (the listing was once blocked by nl "hoe", sv "pinga"); reword any vulgar or ambiguous term in that locale file.
- [ ] **Step 3:** Site: add `{ id: "guessLeaderboard", name: "/guess leaderboard", description: "This server's guess-the-song ranking, this month or all time", usage: "/guess leaderboard [period]", category: "Music", isNew: true }` after `guessStop` in commands.ts; in commandDocs.ts `guess` entry, usage `/guess <start|stop|leaderboard> ...`, subcommand `{ name: "leaderboard", options: [{ name: "period", type: "choice", required: false, choices: ["This month", "All time"] }] }`, example `/guess leaderboard period:All time`. If the site has per-locale message files for these docs, run its translate script too.
- [ ] **Step 4:** Add a changelog entry to `UPDATES.md` in its existing format.
- [ ] **Step 5:** `npm test` PASS, `npx tsc --noEmit -p .` clean, `cd dashboard && npx tsc --noEmit` clean (run builds on a worker with `srv`, not this PC).
- [ ] **Step 6:** Commit `chore(guess): translations, site docs, changelog`.
- [ ] **Step 7: Deploy — ask the owner first.** On approval: push `music`, deploy bot + dashboard on box83 per the deployment memory (`docker compose --profile fleet up -d` after build, prune build cache), then in a test server: finish a queue → 🎮 button visible → game starts; final card shows rank line + 🔁; `/guess leaderboard` lists the score; a `botevents` doc with `kind: "game", source: "panel"` exists.
