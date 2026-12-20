# Listener levels and the listening card (2026-12-16)

## Why

Owner: "generate assets for a user card based on the music they listen and other stuff
... a level system or something to keep the users listening." New servers churn in the
first session (memory: first-session-churn); people have no personal reason to come back.
A level that grows with real listening, a card worth showing off, and art that unlocks
gives them one.

## Goals

- Every person in a voice channel where a Bypass bot plays earns XP for the minutes they
  actually listen; requesting songs and daily streaks add a little.
- `/user profile` renders a card image: the person's top artists printed as a festival
  lineup, level, tier stamp, XP bar, hours, songs, streak and top genre, on a genre panel.
- Personal poster: from level 10 a unique AI artwork made from the person's genres
  replaces the genre panel (`/user poster`).
- `/user leaderboard`: the server's top listeners by XP.
- Level-ups are announced briefly in the music channel (deleted after 2 minutes; a
  Manage Server button turns them off for the server).

## Non-goals

- No web version of the card yet (the dashboard can reuse the renderer later).
- No XP for AFK farming: listening XP is capped per day and deafened members earn none.
- No artist names or likenesses in generated art.

## Approaches considered

- A. Asset pack generated once, cards composed from real stats: consistent, free per card,
  instant, but alike within a genre.
- B. Per-user AI art for every card: unique, but paid per card, 30-60 s, can go wrong.
- **C. Both (owner's pick):** the pack is the base; a personal poster unlocks at level 10,
  so the art itself is a reward for listening.

## Design (builder's calls, stated)

- **XP:** 1 XP per minute listened (bot playing, member not deafened, not a bot), capped at
  240 per UTC day; +3 per requested song that starts, capped at 60 per day; first listen of
  a day continues or resets the streak and gives 10 x min(streak, 7) XP. A Redis
  `SET NX` per user per minute stops two bots in one channel paying twice.
- **Curve:** level n -> n+1 costs 60 + 20(n-1) XP. Level 2 = 1 h, level 10 = 21 h,
  level 25 = 116 h. Tiers: 1 Ticket Holder, 5 Front Row, 10 Backstage (poster unlock),
  20 Side Stage, 35 Main Stage, 50 Headliner.
- **Taste:** per-minute listening minutes per artist (normalised track author), top 200
  kept. Genre: Claude Haiku sorts unknown artists into 12 buckets (pop, hiphop, rock,
  electronic, latin, rnb, metal, indie, jazz, classical, asiapop, country; else mixed),
  cached forever in `artistgenres`.
- **Storage:** `listenerprofiles` (one doc per user, guild ids for the leaderboard),
  `listenerposters` (the poster bytes, apart so profile reads stay small).
- **Rendering:** `@napi-rs/canvas`, 1200x675 PNG, festival-bill tokens (DESIGN.md):
  stock paper, ink, Anybody condensed caps, Public Sans, stage colours. Noto fonts in the
  image cover non-Latin names.
- **Assets:** 13 genre panels (1024x1536) and 6 tier stamps (transparent) generated with
  gpt-image-2.6 through the openai-image skill; prompts in
  `music-bot-assets-src/profile/generate.sh`, shipped as webp in `assets/profile`.
- **Poster:** `services/ai/images.ts` from the bot: Venice first (`VENICE_API_KEY`, model
  `VENICE_IMAGE_MODEL`, default gpt-image-2-6-sunburst, ~$0.07 at medium), OpenAI as the
  fallback (`OPENAI_API_KEY`, `OPENAI_IMAGE_MODEL`). Owner's call (2026-12-16): Venice for
  images from now on (reversed 2026-12-20: OpenAI first, Venice always last). Off until one key is in box83 .env (owner adds it), one per user per
  14 days, fleet cap per month (`LEVELS_POSTER_MONTHLY_CAP`, default 60).
- Private (linked) bots earn XP too: same database, same person.

## Left to the builder

Exact layout spacing, copy, emoji, translations (en.json then translateLocales).
