# Guess the song: discovery and server ranking

Date: 2026-12-06 · Status: approved by owner 2026-12-06

## Why

`/guess` (services/guessGame.ts, live since 2026-11-26) works, but nobody finds it:
prod telemetry shows 2 `/guess start` in total, 1 user, 1 server (the owner testing,
2026-12-05). Nothing in the bot mentions the game: not the welcome card, not the
player panel, not `/help` beyond the command list. The owner wants the game
discovered first, and a ranking so that people who play have a reason to come back.

Success = after deploy, telemetry shows games started from the new entry points,
and more than one server plays within two weeks.

## Goals

1. **Panel entry point.** When a queue ends naturally, the frozen player panel
   ("🏁 Queue ended", `PlayerPanelService.end(queue, "ended")`) gets a
   **🎮 Guess the song** button. Pressing it starts a default game (5 rounds, genre
   `top`) in the presser's voice channel, with the same checks as `/guess start`.
   Only the `ended` state gets it: `stopped` and `disconnected` mean people are
   leaving.
2. **Play again.** The final scores card (`renderFinal`) gets a **🔁 Play again**
   button that starts a new game with the same genre and round count. It must work
   after a bot restart, so its custom id carries genre + rounds, not the old game id.
3. **Mentions.** One short line about the game in the welcome card tips
   (`welcome.tips`, services/welcome.ts) and in `/help` (commands/help.ts), using
   `mention("guess", "start")` like the other tips.
4. **Persistent server ranking.**
   - New Mongo collection (mongoose model in `models/`, same style as the others):
     per server, per user, per period, the totals `points`, `correct`, `games`,
     `wins`. Periods: the calendar month (`YYYY-MM`, UTC) and all-time.
   - Written once when a game ends (`endGame`), for every player with points,
     whatever the end reason, as long as at least one round was resolved. Points
     earned in a stopped game still count. `games` +1 for each player who scored,
     `wins` +1 for the top player only when the game reached its last round
     (reason `finished`).
   - `/guess leaderboard [period: month | all]` (default `month`): top 10 of this
     server with medals, plus the caller's own line when they are outside the top 10.
     Answer is public (not ephemeral), no pings (`allowedMentions: { parse: [] }`).
   - The final scores card adds one line with the winner's monthly position in the
     server after this game (e.g. "🏅 @Ana is #2 this month in this server").
5. **Measure it.** Every game start records where it came from: `command`,
   `panel` or `again`, so a Mongo query can tell whether the buttons drive plays.

## Non-goals

- Proactive prompts (bot posting "let's play" on its own, game nights): rejected,
  unsolicited posts risk kicks and first-session churn is already 4/7.
- Off-Discord promotion (site page, App Directory media, Shorts): later, if people play.
- Global cross-server ranking, typed answers, new game modes, a dashboard page.
- Anti-farming rules: a solo player can pile up points, but only inside their own
  server's ranking. Accepted.

## Anti-goals (a failure even if it works)

- Any message the bot posts without someone triggering it.
- Any ping: rankings and cards mention users but never notify them.
- Spoiling a round: the game's existing rules (no panel, no voice status, no
  telemetry or logs naming the song while a game runs) must still hold.
- A ranking write that delays or breaks the end of a game: if Mongo is slow or
  down, the final card still posts (write with a timeout / fire-and-forget, log
  the failure).

## Constraints

- **Fleet:** 4 bot instances share one Mongo, so a server's ranking is the same
  whichever Bypass runs the game. Button starts must apply the same fleet rule as
  the command (`servedByOtherInstance`) and the same permission/voice checks.
- **One start path.** `startGame` today takes a `ChatInputCommandInteraction`.
  Make it accept the button interaction too (both can `reply` / `deferReply` /
  `editReply`) instead of copying its checks. A button start must post the intro
  as a new message, leaving the panel or final card in place.
- **Component router:** `guess:<gameId>:...` is taken by the running game's
  buttons and answers "this game is over" for unknown ids. The new buttons need
  ids the handler can tell apart (e.g. a separate prefix), handled before the
  game lookup.
- **i18n:** new strings go in `locales/en.json`, then `node scripts/translateLocales.mjs`
  fills the other 29 locales. Command and option descriptions are localized too.
- **Discord App Directory:** command descriptions in every locale are scanned for
  bad words (the listing was blocked once by nl "hoe" and sv "pinga"). Check the
  new subcommand's translations before deploy.
- **Command registration:** a new subcommand changes the registered command, so
  `expectedCommands.json` and the site's command data (`dashboard/src/data/commands.ts`,
  `commandDocs.ts`) must list `/guess leaderboard`.
- Code quality rule (owner): reuse the existing render helpers (`scoreLines`,
  `MEDALS`, `rankScores`) instead of duplicating them; pure ranking logic gets unit
  tests next to `tests/unit/guessLogic.test.ts`.

## Approaches considered

- **A. Entry points where the bot already posts** (panel at queue end, play again,
  welcome/help lines) + server ranking. **Chosen by the owner.** Cheap, no
  unsolicited messages, catches people when they are in voice with nothing playing.
- **B. Proactive prompts** (bot suggests a game when 3+ people idle in voice;
  weekly game night). More reach, but spam risk on servers that already churn fast.
- **C. Off-Discord** (site `/games` page, listing media, Shorts). Brings new
  servers, slow, does nothing for current ones.

## Calls made after the builder check (designer's, owner may override)

- **Server rules apply to buttons.** A button start passes the same server gate as
  `/guess` (`guildGate` in structs/Bot.ts: disabled commands, allowed text channels,
  cooldown). Extract those checks so the command path and the button path share
  them; don't patch `startGame` alone. The panel and Play again buttons are not
  shown at all when `guess` is disabled in that server.
- **Measurement stays in Mongo.** One telemetry record per game that actually
  begins (intro posted), with its source (`command` / `panel` / `again`). Refused
  presses are not counted as starts. No admin console or dashboard change; counts
  come from a Mongo query (weekly report can pick it up later).
- **Panel lifetime (owner approved).** The frozen "Queue ended" panel normally
  deletes itself after 3 min (`FROZEN_PANEL_TTL_MS`); when it carries the
  🎮 button it stays 10 min instead. Other frozen states keep 3 min.
- **Play again only after `finished` and `stopped`.** After `empty`, `music`,
  `disconnected` or `error`, a new game would be refused or play to nobody.

## Left to the builder

- Collection name, schema field names and indexes (the leaderboard query is
  "top N by points for guild + period"; tie order = points, then correct, then
  earliest).
- How the start source is recorded (an optional field on the existing `BotEvent`
  command record, or a separate event) as long as `/admin` can count starts by source.
- Exact wording of the new strings and button labels.
- Whether the panel button reuses `finalContainer` with an extra action row or a
  new render helper.
