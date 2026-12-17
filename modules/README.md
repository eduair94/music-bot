# Feature modules

Bypass is a music bot first. Everything a server may want on top of music
(moderation, economy, tickets, giveaways, AI characters…) lives here, one
folder per domain, so each can grow, be tested and be turned off on its own.
Core music (playback, queue, sources, the player) stays in `commands/` and
`services/`.

## Layout

```
modules/
  registry.ts              every module, one line each (help-menu order)
  <name>/
    manifest.ts            name, toggleable, intents, lazy load() — tiny, always imported
    index.ts               default export defineModule({ commands, setup })
    commands/<command>.ts  one file per top-level slash command
    services/              logic; pure rules in their own file (e.g. casesLogic.ts)
    models/                Mongoose models of this module only
```

`<name>` is lowercase letters/digits (`moderation`, `economy`, `tickets`).
It is also:

- the locale namespace: `locales/en.json` → `"<name>": { … }`, plus the
  settings copy `"modules": { "<name>": { "name": "…", "description": "…" } }`;
- the prefix of its component custom ids: `<name>:…` or `<name>x:…`
  (`registerComponentHandler(namespace, handler, "<name>")` — the third
  argument makes its buttons stop where the server turned the module off);
- the key in `GuildSettings.disabledModules` when a server turns it off.

## Rules

- **Commands budget.** Discord keeps 100 global slash commands; the bot has
  about 70 before modules. `tests/unit/commandBudget.test.ts` counts them all.
  Prefer subcommands of one command over new top-level commands. Keep the
  names people already type in other bots (`/ban`, `/daily`, `/fish`) for the
  few that are used most.
- **Intents.** Only non-privileged ones, in the manifest. `GuildMembers`,
  `GuildPresences` and `MessageContent` need Discord's review for the
  primary (verified); the registry test refuses them. Design around it:
  interactions carry the member; forwarding a message needs no content.
- **Modules load on the primary only** (fleet instances answer no slash
  commands; premium private bots stay music bots), so `setup` runs once.
  Data that any instance produces (listening minutes) is recorded from
  `everyInstance`, which also runs on fleet instances, alone.
  Anything that must survive a restart (a giveaway's end, a timeout's
  expiry, a temp room) is stored in Mongo and rescheduled in `setup`.
- **Permissions.** Set `setDefaultMemberPermissions` on staff commands, and
  check the bot's own permission before acting; say which one is missing
  (`utils/checkPermissions.ts`) instead of failing silently. Respect the
  role hierarchy for moderation.
- **Copy.** Every user-facing string goes through `i18n` (`i18n.__` /
  `i18n.__mf`), English only in `locales/en.json`; the coordinator runs
  `scripts/translateLocales.mjs` for the other 27 languages. Command
  descriptions get `descriptionLocalizations(key)` like the core commands.
- **UI.** Components V2 containers like the core commands (`ContainerBuilder`,
  accent colours from the existing cards), ephemeral replies for errors and
  private views.
- **Tests.** `tests/unit/modules/<name>/*.test.ts`. Pure logic (odds, cooldowns,
  escalation, winners) lives in its own file so it is tested without Discord
  or Mongo.
- **Leaderboards.** A module that ranks members registers a board in
  `structs/leaderboards.ts` from its setup; `/leaderboard` shows them all.
- **Site catalogue.** Every command and subcommand gets an entry in
  `dashboard/src/data/commands.ts` + `dashboard/messages/en/commandsData.json`
  (`dashboard/src/data/commands.test.ts` fails otherwise).

## Adding a module

1. `modules/<name>/manifest.ts`:

   ```ts
   import { defineManifest } from "../../interfaces/Module";
   export default defineManifest({ name: "<name>", toggleable: true, load: () => import(".") });
   ```

2. `modules/<name>/index.ts`:

   ```ts
   import { defineModule } from "../../interfaces/Module";
   import ban from "./commands/ban";
   export default defineModule({ commands: [ban], setup: ({ client, isPrimary }) => { … } });
   ```

3. One line in `modules/registry.ts`.
4. Copy in `locales/en.json`, catalogue entries, tests.
