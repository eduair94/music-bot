# Short videos (YouTube Shorts, TikTok, Instagram Reels)

Six scripts of about 30 seconds, each a screen recording of real Discord and the real dashboard. Same rules as [OUTREACH.md](OUTREACH.md): only claims the bot backs up (PRODUCT.md, *Never claim*), the server count from `/status` on the day you post, nothing about other bots that isn't on `/compare` or `/alternatives` with a source.

## How to record

- **Format:** 1080×1920 vertical, 25–40 s. Record Discord at 125% zoom so text reads on a phone; crop to the part that matters.
- **Server:** a clean test server with a few channels (`#general`, `🔊 Lounge`, `🔊 Gaming`). No real usernames or other people's messages on screen.
- **Audio:** keep the music that plays in the clip quiet and short (a few seconds). Platforms mute or block clips with long copyrighted music; your voice or on-screen text carries the video. Royalty-free tracks or `/radio lofi` are the safest picks for the demo.
- **Text on screen:** big, 3–6 words at a time, the hook in the first second.
- **Voice:** optional. If you talk, talk in the language of the title. Spanish versions of each script work as-is; post them as separate videos with their own `utm_campaign`.
- **End card (last 2 s):** "Bypass · free Discord music bot · link in description".

## Links (one per video, so `/admin` → Growth can judge each one)

```
https://music-bot.checkleaked.com/?utm_source=youtube&utm_medium=video&utm_campaign=short-<slug>
https://music-bot.checkleaked.com/?utm_source=tiktok&utm_medium=video&utm_campaign=short-<slug>
```

YouTube: put the link first in the description and in a pinned comment. TikTok: link in bio, and say "link in bio" in the last second. The first-touch cookie keeps the source when the viewer clicks *Add to Discord* later.

Track them in GA4 (Acquisition → Traffic acquisition, filter session campaign `short-*`) and in `/admin` → Growth (joins by source `youtube` / `tiktok`).

---

## 1. How to add a music bot to Discord (slug `add-music-bot`)

People search this every day; it's the evergreen one. Post it first.

**Title:** How to add a music bot to your Discord server (free, 30 seconds)
**Description:** Add Bypass to your server, join a voice channel, type /play. Free, slash commands, works with YouTube, Spotify, SoundCloud, Apple Music and Deezer links. [link]
**Tags:** discord music bot, how to add music bot discord, discord bot tutorial, discord music

| Time | Screen | Text on screen |
|---|---|---|
| 0–2 s | Empty voice channel, cursor hovering | "Music in your Discord in 30 seconds" |
| 2–8 s | Site → *Add to Discord* → Discord's screen → pick server → *Authorize* | "1. Add the bot" |
| 8–12 s | Welcome card appears in `#general` | "It says hi" |
| 12–20 s | Join `🔊 Lounge`, type `/play` + a song name, card appears, music starts | "2. Join voice · 3. /play" |
| 20–27 s | Click ⏸, ⏭, 🔁 on the player card | "Buttons. No commands to remember." |
| 27–30 s | End card | "Free · link in description" |

## 2. FredBoat is gone (slug `fredboat`)

FredBoat was retired in June 2026 (source on `/alternatives/fredboat`). People with a dead bot in their member list search for a replacement.

**Title:** FredBoat was retired. Here's a free replacement for your Discord
**Description:** The FredBoat team retired the bot in June 2026. Bypass is a free Discord music bot: /play, buttons, lyrics, autoplay, radio. What happened + sources: https://music-bot.checkleaked.com/alternatives/fredboat [UTM link]

| Time | Screen | Text on screen |
|---|---|---|
| 0–3 s | Member list with an offline "FredBoat♪♪" (blur other names) | "Your music bot is gone?" |
| 3–6 s | The r/FredBoat announcement headline (screenshot, cropped) | "FredBoat was retired · June 2026" |
| 6–18 s | Add Bypass → `/play` → music | "Bypass: same idea, still playing" |
| 18–26 s | `/lyrics` button, `/autoplay` on | "Lyrics · autoplay · radio" |
| 26–30 s | End card | "Free · link in description" |

Same script works for Groovy (slug `groovy`, "ended its service in 2021") and Hydra (slug `hydra`, "dropped music in 2023"). Change the headline shot to the source on that `/alternatives` page.

## 3. Control Discord music from your phone (slug `phone-player`)

The dashboard's live player is the part other bots don't show in a clip.

**Title:** Control your Discord music bot from your phone
**Description:** Bypass has a live web player: queue, skip, volume and lyrics from your browser while you game. Free. [link]

| Time | Screen | Text on screen |
|---|---|---|
| 0–2 s | Split: game on PC, phone in hand | "Mid-game. Wrong song." |
| 2–10 s | Phone browser: dashboard player, tap skip; PC shows song change | "Skip from your phone" |
| 10–18 s | Drag a song up the queue, change volume | "Queue · volume · lyrics" |
| 18–26 s | Discord card updates live | "Everyone in voice sees it" |
| 26–30 s | End card | "Free · link in description" |

## 4. Two voice channels, two different songs (slug `two-channels`)

**Title:** Different music in two Discord voice channels at the same time
**Description:** Bypass comes with four free bots per server. Each one plays in its own voice channel with its own queue. [link]

| Time | Screen | Text on screen |
|---|---|---|
| 0–3 s | Two voice channels, people in both (test accounts) | "Lounge wants lofi. Gaming wants metal." |
| 3–12 s | `/play lofi` in Lounge → Bypass joins | "Bypass takes one" |
| 12–20 s | `/play` in Gaming → Bypass 2 joins | "Bypass 2 takes the other" |
| 20–26 s | Dashboard: two live players side by side | "Both on one dashboard" |
| 26–30 s | End card | "4 bots, free · link in description" |

Before recording, check Bypass 2 is in the test server (the welcome card offers it).

## 5. Guess the song (slug `guess`)

A game clip people share with their friends.

**Title:** Play "guess the song" in your Discord voice channel
**Description:** /guess plays song previews in voice; pick the right song first, faster answers score more. 3 to 15 rounds, nine genres. Free with Bypass. [link]

| Time | Screen | Text on screen |
|---|---|---|
| 0–2 s | `/guess` typed, game card appears | "Guess the song. In voice." |
| 2–15 s | Preview plays (keep it short), two test accounts pick answers, one gets it first | "Fastest right answer wins" |
| 15–25 s | Scoreboard, then `/guess start genre:` choices | "Rounds · points · 9 genres" |
| 25–30 s | End card | "Free · link in description" |

## 6. Synced lyrics in Discord (slug `lyrics`)

**Title:** Live synced lyrics in Discord (karaoke night)
**Description:** Press Lyrics on the Bypass player and follow the lines as the song plays. Free. [link]

| Time | Screen | Text on screen |
|---|---|---|
| 0–2 s | Player card, finger on 🎤 Lyrics | "Karaoke night?" |
| 2–20 s | Live lyrics message following the song (pick a song that has synced lyrics; check before recording) | "Lines follow the song" |
| 20–26 s | `/effects karaoke` (optional) | "Karaoke effect too" |
| 26–30 s | End card | "Free · link in description" |

---

## Posting plan

- Week 1: #1 and #2 on YouTube Shorts and TikTok. Week 2: #3 and #4. Week 3: #5 and #6.
- Reply to every comment in the first day; send questions people ask into `/feedback` or the support server FAQ.
- After three weeks compare channels in `/admin` → Growth (joins and first songs by source) before recording more. Make more of whatever brought servers that played music, not whatever got views.
