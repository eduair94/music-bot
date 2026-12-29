# Bypass (music-bot)

Discord music bot in TypeScript plus its website and web panel. This repository is **public**: no secrets, server addresses, member data or cookie files in code, docs, commits or PRs.

## Where things are

- `commands/`, `services/`, `structs/`, `utils/`: core music bot. `modules/<name>/`: everything else (rules in `modules/README.md`).
- `shared/`: code used by both bot and website. `dashboard/`: Next.js site and panel (port 4123).
- `locales/`: bot strings. `dashboard/messages/`: site strings (`dashboard/I18N.md`). `DESIGN.md`: site design.
- `ARCHITECTURE.md` for data flow. `DEVELOPMENT.md` predates `modules/`, so trust the tree. `TESTING.md` lists owner slash commands, not how to test.

## Branch first

- Production is the branch `music`, and the checkout you are in may be a feature branch far behind it. Run `git fetch origin`, compare with `origin/music`, and start work from there (a sibling worktree if the checkout is busy).
- A daily unattended run and other sessions push to `music`, so fetch again before pushing.
- Worktrees here often junction `node_modules` to the main checkout: unlink the junction before `git worktree remove`, and do not `npm install` through it.

## Commands (on a worker, not this PC)

```bash
srv run -- "npm ci && npm ci --prefix dashboard"     # install both
srv run -- "npx tsc --noEmit -p tsconfig.json"        # bot typecheck
srv run -- "npx vitest run tests/unit/fleet.test.ts"  # one bot test
srv run -- "npm test"                                 # all bot tests
srv run -- "npm run build"                            # bot build (tsc)
srv run -- "npm test --prefix dashboard"              # all site tests
srv run -- "cd dashboard && npx vitest run src/auth.test.ts"       # one site test
srv run -- "cd dashboard && npx tsc --noEmit -p tsconfig.json"     # site typecheck
srv run -- "npm run lint --prefix dashboard"          # site lint (the bot has none)
srv run -- "npm run build --prefix dashboard"         # site build
```

Do not run `npm run format`: it rewrites every TypeScript file.

## Shipping

- A push to `music` runs `.github/workflows/deploy.yml`, which deploys to production. Never build, copy or restart anything on the server by hand.
- CI runs **only the changelog check and the two test suites**: no typecheck, lint or build, and nothing on PRs. Run typecheck and build yourself first.
- **Every improvement is told.** A `feat`, `fix` or `perf` commit that touches the product adds one plain-English line at the top of `dashboard/src/data/updates.ts` (what a person using Bypass gets, never internals, numbers of ours or security details). The site shows it at `/changelog` and the bot posts it in the Discord #changelog within about 10 minutes. Nobody can notice the change: write `Changelog: none` in the commit message. Without either, the deploy stops (`scripts/check-changelog.mjs`; try it with `node scripts/check-changelog.mjs origin/music`). A big release also gets an entry in `shared/changelog.ts`, which pings.
- The server then builds the images and runs `scripts/deploy/remote-deploy.sh`, which rebuilds only services whose inputs changed. A change under bot folders or `shared/` restarts the bots and cuts live music, so batch bot changes; `dashboard/`-only changes leave the bots running.
- Pushes touching only `*.md` or `docs/` do not deploy.
- `scripts/deploy/music-bot-deploy` is installed on the server by hand: a change to it needs the owner.
- Verify: `gh run watch` until the deploy log says `deployed <sha>`, then check https://bypassmusicbot.com, `/status` and `/api/public/stats`, plus the feature you changed.
- Undo: `git revert <sha>` and push to `music`.

## Traps

- Production images drop devDependencies (`Dockerfile`, `Dockerfile.dashboard`): anything imported at runtime goes in `dependencies`, or the containers crash-loop.
- A new top-level folder the bot needs must be added to `Dockerfile` (COPY) and to `BOT_INPUTS` in `scripts/deploy/remote-deploy.sh`.
- Lockfiles must work with npm 10 (Node 22 in CI and images). After changing dependencies with npm 11: `npx -y npm@10 install --package-lock-only`.
- Under `dashboard/src/app/[locale]/`, never set `dynamicParams = false`: every non-English page 404s.
- Tailwind: the `@source not` lines and `@import "tailwindcss"` stay in `dashboard/src/app/site.css`, never in `globals.css`, or signed-in pages lose utilities.
- No horizontally scrolling rows on mobile (owner rule): wrap, grid or collapse; check 320 and 390 px.
- Bot strings go through `utils/i18n.ts`, and every key you use must exist in `locales/en.json`. A translated command name or description must not spell an English slur (`tests/unit/commandLanguage.test.ts`), or Discord delists the app.
- A new command also needs its entry in `dashboard/src/data/commands.ts` and `dashboard/messages/en/commandsData.json`; global commands are capped at 100.
- Playback and player events: fake streams and queues have passed while real playback broke. Also run the harness `~/.claude/incremental-improvement/music-bot-e2e.ts` (notes in `music-bot.md` beside it).
- Every track failing with HTTP 403 usually means a stale yt-dlp in the image (`update-ytdlp.sh`), not cookies.

## Done

Based on current `origin/music`; a test for the change; its changelog line; bot and site typecheck, tests and builds green for what you touched; pushed, the deploy run green and the change checked live, or a clear statement that it is not deployed.
