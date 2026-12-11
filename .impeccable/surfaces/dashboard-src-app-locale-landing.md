---
version: 1
slug: "dashboard-src-app-locale-landing"
primary_target: "dashboard/src/app/[locale]/(landing)"
related_targets: ["dashboard/src/components/landing"]
---

# Surface brief: public site (Persuade)

Scope: the public site under `dashboard/src/app/[locale]/(landing)` (home, commands, compare, alternatives, install, support, status, invite, assistant, privacy, terms) and its components in `dashboard/src/components/landing`. Moves the site off the studio-console look (coal/amber) into the dashboard's festival-bill world, so the site and the panel read as one product.

Mode: Persuade. Audience: Discord server admins deciding in seconds whether to add a music bot. What they must believe: adding it is easy and free (owner, 2026-12-11). Proof on hand: live public stats (servers, members, songs), real commands, the comparison table with sources; no testimonials or invented numbers. Primary action: Add to Discord (`/invite?ref=site-<placement>`, real `<a>` links, `data-track-location` kept). Constraints: WCAG 2.2 AA, no horizontal scroll at 320-390 px (tables reflow to stacked rows), Lighthouse mobile performance kept near 95+, 10 locales via next-intl, true claims only (PRODUCT.md).

Approved comp: `.impeccable/mocks/decision/site/gate.png` (locked in the surface round 2026-12-11).

## Direction contract

THESIS: The homepage is the festival entrance. One printed gate banner says the offer, the Add to Discord button is the turnstile, and three numbered wayfinding signs walk a visitor from add to music. It refuses the split hero (copy left, product mock right, badge row) and the dark neon console.

OWN-WORLD: Poster stock #f2ede4 with paper grain, ink #151515, hairline rules #cfc6b8, 2px ink rule under the bar. Anybody condensed caps (wdth 74, 800) for the banner, sign titles and stage names; Public Sans for everything read. Stage inks (red, cobalt, yellow, green) only where they mean the four bots: sign rules map to the bot that will play, stage columns below. Discord blurple only on Add to Discord.

STORY: A visitor reads FREE ENTRY, sees the three steps, presses Add to Discord; scrolling shows the four free stages, what each does, how Bypass compares, the price, the commands and answers.

FIRST VIEWPORT: Bar: wordmark left, Features, Commands, Compare, Support, Log in, ink Add to Discord right, 2px ink rule. Full-width banner headline in two-thirds of the width's cap height, sub line, centred blurple Add to Discord (free) with See the commands link under it, then three outlined signs with colour rules and arrows, then the FOUR FREE BOTS rule line and the four stage heads peeking at the fold.

FORM: The Gate (festival entrance signage), position 6 of my ordered list, dealt as the lead and locked. seed:cd8ea3ec95f8799b. Signature interaction: the three signs light in order (rule draws, arrow drops) once on load; the stage heads below print in with the dashboard's print-pull.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
