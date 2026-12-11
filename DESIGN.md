---
name: Bypass Dashboard and Site
description: The signed-in server dashboard and the public site as one festival bill, with one printed stage per bot instance on a shared clock.
colors:
  stock: "#f2ede4"
  stock-deep: "#e8e1d4"
  paper: "#fbf8f2"
  ink: "#151515"
  ink-2: "#3d3a35"
  ink-3: "#6b665d"
  rule: "#cfc6b8"
  rule-soft: "#e0d8ca"
  rule-absent: "#8a8378"
  now: "#d4001f"
  stage-1: "#e8402a"
  stage-2: "#2a5bd7"
  stage-3: "#f5b700"
  stage-3-text: "#9a7300"
  stage-4: "#1f9d55"
  stage-5: "#c2187a"
  stage-6: "#0f8a8a"
  stage-7: "#f07d16"
  stage-8: "#7c4ddb"
  signal: "#17733f"
  blurple: "#5865f2"
  blurple-deep: "#4752c4"
typography:
  display:
    fontFamily: "Anybody, Arial Narrow, sans-serif"
    fontSize: "64px"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 74"
  headline:
    fontFamily: "Anybody, Arial Narrow, sans-serif"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 74"
  title:
    fontFamily: "Anybody, Arial Narrow, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 74"
  clock:
    fontFamily: "Anybody, Arial Narrow, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1
    fontVariation: "'wdth' 74"
    fontFeature: "'tnum' 1"
  body:
    fontFamily: "Public Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'tnum' 1"
  body-sm:
    fontFamily: "Public Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.35
    fontFeature: "'tnum' 1"
  label:
    fontFamily: "Public Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"
rounded:
  hairline: "2px"
  tight: "3px"
  base: "4px"
  pill: "9999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  section: "48px"
  section-lg: "64px"
components:
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.stock}"
    rounded: "{rounded.base}"
    padding: "0 16px"
    height: "40px"
  button-ink-hover:
    backgroundColor: "{colors.ink-2}"
  button-outline:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    padding: "0 16px"
    height: "40px"
  button-outline-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.stock}"
  button-danger:
    textColor: "{colors.now}"
    rounded: "{rounded.base}"
    padding: "0 16px"
    height: "40px"
  text-input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
    padding: "0 12px"
    height: "40px"
  nav-tab-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.stock}"
    rounded: "{rounded.base}"
  set-block:
    backgroundColor: "{colors.stage-1}"
    textColor: "#ffffff"
    rounded: "{rounded.tight}"
    padding: "10px 12px"
  button-discord:
    backgroundColor: "{colors.blurple}"
    textColor: "#ffffff"
    rounded: "6px"
    padding: "0 48px"
    height: "84px"
  button-discord-hover:
    backgroundColor: "{colors.blurple-deep}"
  stats-strip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.stock}"
    padding: "10px 24px"
---

# Design System: Bypass Dashboard and Site

<!-- impeccable:design-map -->
Name: Bypass Dashboard and Site
Colors: primary: ink #151515; secondary: stage-1 #e8402a; neutral: stock #f2ede4; primary: now #d4001f; secondary: stage-2 #2a5bd7; secondary: stage-3 #f5b700; secondary: stage-3-text #9a7300 (+15 more in the sidecar)
Fonts: Anybody (display, headline, title, clock); Public Sans (body, body-sm, label)
Spacing: xs 6px, sm 8px, md 12px, lg 16px, xl 24px, section 48px, section-lg 64px
Radius: hairline 2px, tight 3px, base 4px, pill 9999px
North Star: "The Clash Finder"
Rules:
- The Stage Owns Its Colour Rule. A stage colour always means that bot instance, on every screen.
- The One Red Line Rule. NOW red (#d4001f) marks the present moment and refusals.
- The Bill Voice Rule. Anybody caps is reserved for names, titles and times: things that would be printed on the bill.
- (+4 more)
Elevation:
- Menu lift: 0 12px 32px -12px rgb(21 21 21 / 0.35)
- Stub lift: 0 10px 28px -14px rgb(21 21 21 / 0.45)
- Tooltip lift: 0 8px 20px -10px rgb(21 21 21 / 0.6)
- Edge lift: -16px 0 40px -20px rgb(21 21 21 / 0.45)
Don't:
- Don't use stage colours as generic accents, status colours or decoration.
- Don't use NOW red for anything but live time, the caret, danger and refusals.
- Don't put shadows on printed elements; shadows belong to menus, tooltips, toasts, drawers and the save bar only, and are never hard offset blocks.
- Don't add a dark mode or neon glow, or use Discord blurple outside Discord-branded login and add-to-server buttons.
- Don't set small caps tracked labels above titles; caps micro-labels are for table column headers and verdict words only.
- Don't bring the studio-console styling (coal/amber, glowing LEDs, rasters) into `.fest` or `.site` screens, or mix bill pieces into `/insights`; it keeps the studio console until it is redrawn whole.
- Don't let a public page scroll sideways on a phone, or pad sections beyond `section-y`.
Map: dashboard/src/app/[locale]/(auth)/login
Map: dashboard/src/components/admin/ui.tsx
Map: dashboard/src/lib/dash/stages.ts
Map: dashboard/src/app/fonts/bill.ts
Map: dashboard/scripts/slim-fonts.py
Map: dashboard/src/app/[locale]/layout.tsx
Map: dashboard/src/components/fest/TopBar.tsx
Map: dashboard/src/app/[locale]/(landing)/layout.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
