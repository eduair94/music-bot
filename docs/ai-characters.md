# AI characters, /talk and /imagine

The `characters` feature module (`modules/characters/`): Green-bot's `/talk`, `/characters`, `/forget` and `/imagine` as three commands. Servers can turn it off in `/settings modules`.

## Commands

| Command | What it does | Who |
|---|---|---|
| `/talk character: message:` | The character answers in the channel. With **Manage Webhooks** the bot posts as the character (its name, its emoji as the avatar); without it the answer is a card in the reply. Under every answer a **Reply** button opens a modal to keep talking (the bot has no Message Content intent). | Anyone (daily limit) |
| `/character list` / `info` | The seven built-in characters (`data/personas.ts`) and the server's own; info has a **Talk** button. | Anyone |
| `/character create` / `edit` / `delete` | A form (name, short description, personality, emoji, colour). Claude reviews every new or edited character and refuses real people, sexual, hateful, harassing or dangerous ones; when the review can't run, nothing is saved. Delete asks to confirm and erases the character's memories. | Manage Server |
| `/character forget [character]` | Erases what one character, or all of them, remember of you in this server. | Anyone |
| `/imagine song prompt: [genre]` | A song idea in text: title, key, tempo, sections with lyrics and chords. No audio is made (there is no music-generation API), and the card says so. | Anyone (counts as a chat use) |
| `/imagine image prompt: [style] [size]` | One image through `services/ai/images.ts` (OpenAI, then Venice last). Registered only when `OPENAI_API_KEY` or `VENICE_API_KEY` is set; left out of the site catalogue until then. | Anyone (daily limit) |

## Memory

Per member × character × server (Mongo `charactermemories`): the last 12 messages, each cut to 700 characters, and up to 600 characters of notes the character rewrites with every answer (one Claude call returns `{ reply, notes }`). A conversation is forgotten 30 days after its last message, by `/character forget`, or when its character is deleted.

## Safety

- Every persona is wrapped in the same rules (`services/prompts.ts` `CHARACTER_RULES`): fictional AI character that never claims to be a real person, safe for work, never anything sexual involving minors, no harassment, no copied lyrics, no personal data, no mentions, short replies. The member's text is passed inside `<message>` tags as data.
- A cheap word screen (`services/safety.ts`) refuses sexual content involving minors before any call, and any sexual or nude image prompt (NSFW is off everywhere).
- Images ask for safe-for-work art with no real, identifiable people; OpenAI applies its own moderation, and when it blocks or fails the request goes to Venice in `safe_mode`, whose flagged or blurred images count as a failure.
- Answers never ping (`allowedMentions: none`, mentions stripped). Logs carry ids, model and cost, never what members wrote; Claude calls are recorded in `claudeusage` like the AI DJ's (`characters_chat`, `characters_review`, `characters_song`).

## Limits and cost

Daily counters in Mongo `aiquota` (the AI DJ's, `services/ai/aiAccess.ts`), refunded when a call gives nothing. Premium = the `ai_dj` perk or a premium server; the bot owner has no daily cap. Also one request at a time per member and short bursts (chat 5 a minute per member, 30 per server; images 2 per 2 minutes per member, 6 per 5 minutes per server).

| Variable | Default (free / premium) | Notes |
|---|---|---|
| `CHARACTERS_FREE_DAILY` / `CHARACTERS_PREMIUM_DAILY` | 60 / 500 | Character answers and song ideas per server per UTC day. |
| `CHARACTERS_MEMBER_DAILY` / `CHARACTERS_MEMBER_PREMIUM_DAILY` | 20 / 100 | The same per member, across servers. |
| `IMAGINE_FREE_DAILY` / `IMAGINE_PREMIUM_DAILY` | 3 / 30 | Images per server per day. |
| `IMAGINE_MEMBER_DAILY` / `IMAGINE_MEMBER_PREMIUM_DAILY` | 2 / 10 | Images per member per day. |
| `IMAGINE_FLEET_DAILY` | 150 | Images across every server per day (a cost ceiling). |
| `CHARACTERS_CUSTOM_FREE` / `CHARACTERS_CUSTOM_PREMIUM` | 3 / 25 | Custom characters a server may keep. |
| `CHARACTERS_MODEL` | `claude-haiku-5-5` | Chat, reviews and song ideas. |
| `CHARACTERS_EFFORT` | `low` | `output_config.effort`. |
| `IMAGINE_QUALITY` | `medium` | `low`, `medium` or `high`. |

Measured 2026-12-17 on `claude-haiku-5-5`, effort low, credit keys: a first chat answer 4 s, ~950 input + 225 output tokens, about US$0.0002; a character review 1.5 s, US$0.00007; a 5-section song idea 5 s, US$0.0003.

`/talk`, `/character` and `/imagine song` need a Claude key (`CLAUDE_CREDIT_KEYS`, see `docs/ai-dj.md`); without one `/talk` and `/character` are hidden.
