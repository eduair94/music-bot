# OAuth Redirect Attribution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Attribute joins from bot lists that only accept raw Discord invite links, via OAuth `redirect_uri` + `state`.

**Architecture:** Discord redirects to `/invite/added?guild_id&state` after the add; the dashboard stores an InviteClick with `guildId`; the bot waits ~15 s after a fresh join and prefers an exact-guild click.

**Tech Stack:** Next.js 15 App Router (dashboard), discord.js bot, Redis list `growth:invite_clicks`, vitest.

**Spec:** docs/superpowers/specs/2026-11-29-oauth-redirect-attribution-design.md

## Global Constraints

- Never accept `u-*` referral codes, `direct`, or `site-*` placements as redirect state.
- The OAuth `code` is never exchanged or stored.
- Redirect path: `/invite/added`. Bot wait: 15 000 ms after `joinedTimestamp`.

## Review Focus

- Forged `/invite/added?guild_id=<other guild>&state=topgg` → only affects that guild's join (exact match), never another guild's.
- Visitor cancels on Discord (`error=access_denied`) → "not added" page, nothing stored.
- Unfurler/bot UA hits `/invite/added` → nothing stored.
- Missing/garbled `guild_id` or unknown `state` → page renders, nothing stored.
- Restart backfill (old join) → no 15 s wait.

---

### Task 1: Exact-guild attribution (shared + bot logic)

**Files:** Modify `shared/growth.ts` (InviteClick, pickAttribution, constants), `services/growth/logic.ts` (attributionCandidates, attributionDelayMs), `services/growth/acquisition.ts` (claimAttribution). Test: `tests/unit/growth.test.ts`, `tests/unit/growthBot.test.ts`.

**Produces:** `InviteClick.guildId?: string`; `pickAttribution(clicks, joinTs, claimed?, instance?, guildId?)`; `attributionCandidates(clicks, joinTs, instance?, max?, guildId?)`; `INVITE_ADDED_PATH = "/invite/added"`; `REDIRECT_ATTRIBUTION_WAIT_MS = 15_000`; `attributionDelayMs(joinTs: number, now: number): number`; `isRedirectStateRef(ref: string | null): boolean`.

- [ ] Tests: guild-tagged click matches only its guild; exact match beats a newer untagged click; `attributionDelayMs(t, t+2000) === 13000`, `attributionDelayMs(t, t+60000) === 0`; `isRedirectStateRef("discordlistgg")` true, `"u-123456789012345678"`, `"direct"`, `"site-hero"`, `"unknown-x"`, null false.
- [ ] Implement, run `npx vitest run tests/unit/growth.test.ts tests/unit/growthBot.test.ts` → PASS; `npx tsc --noEmit` clean.

### Task 2: `/invite/added` route (dashboard)

**Files:** Create `dashboard/src/lib/invite-record.ts` (move `recordClick`/`pruneOldClicks` out of the invite page + `requestContext()` header/cookie reader), `dashboard/src/app/(landing)/invite/added/page.tsx`; modify `dashboard/src/app/(landing)/invite/page.tsx` to use them; `dashboard/src/lib/invite-click.ts` gains `buildRedirectClick(req, id, now): InviteClick | null`. Test: `dashboard/src/lib/invite-click.test.ts`.

- [ ] Tests: `buildRedirectClick` returns click `{ref:"discordlistgg", guildId, instance:1}` for valid input; null for bad snowflake, disallowed state, `error` param present.
- [ ] Page: noindex metadata; added → "Bypass is in your server" + next steps (join voice, `/play`, links to /install and support); error → "Bypass was not added" + retry `/invite`.
- [ ] `npx vitest run src/lib/invite-click.test.ts`, `npx tsc --noEmit`, `npx next build` OK.

### Task 3: Ship

- [ ] Commit both tasks, push, deploy bot fleet + dashboard on box83.
- [ ] Register redirect URI in Developer Portal (OMEN 15 Chrome); verify authorize URL + Cancel lands on "not added" page.
- [ ] Update discordlist.gg invite field; update BOT_LISTING.md + memory.
