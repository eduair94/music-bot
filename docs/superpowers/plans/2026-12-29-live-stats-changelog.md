# Live stats and changelog: plan

Spec: `docs/superpowers/specs/2026-12-29-live-stats-changelog-design.md`. Built in one session, reviewed once before landing.

- [x] Site: `data/updates.ts`, `lib/changelog.ts` (`changelogDays`, `inlineParts`), `/api/public/updates`, `/changelog`, footer, sitemap, llms.txt, assistant map, 9 languages. Tests: list is valid, days merge newest first.
- [x] Bot: `services/hq/site.ts`, `counters.ts`, `updates.ts`, rules in `logic.ts`, release memory in `supportServer.ts`. Tests: names, missing numbers, posted once, old lines quiet, old releases never repeated.
- [x] Gate: `scripts/check-changelog.mjs` + workflow step. Tests: line, `Changelog: none`, later commit, reverts, non-product files.
- [x] Server layout: `scripts/setupSupportServer.ts` creates the category and counters.
- [x] Rules: `AGENTS.md`, daily task prompt and notes.
- [x] Typecheck, tests, builds, page at 1280/390/320, independent review.

Order at release: create the channels first, then push.
