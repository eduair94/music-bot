/**
 * Home-page FAQ. The English text here also feeds the site assistant
 * (lib/assistant/knowledge.ts) and the dashboard help page; the site renders
 * landing.client.faq.items.<id> from messages/en/landing.json, which must say
 * the same thing (faq.test.ts checks).
 */

export type FAQId = "add" | "sources" | "free" | "modules" | "founder" | "patreon" | "founderLimit" | "multiServer" | "languages" | "noAudio";

/** Question order on the page. The FAQ client component imports only this, so the English text stays out of its bundle. */
export const FAQ_IDS: readonly FAQId[] = ["add", "sources", "free", "modules", "founder", "patreon", "founderLimit", "multiServer", "languages", "noAudio"];

export interface FAQItem {
  /** Stable key of the translated copy: landing.client.faq.items.<id>. */
  id: FAQId;
  question: string;
  answer: string;
}

export const faqs: FAQItem[] = [
  {
    id: "add",
    question: "How do I add Bypass to my Discord server?",
    answer:
      "Click Add to Discord on this page. Discord will ask you to pick a server and authorize the bot. You need the Manage Server permission on that server.",
  },
  {
    id: "sources",
    question: "What can Bypass play?",
    answer:
      "Songs by name, and links from YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Deezer, Tidal, Bandcamp, Vimeo, Twitch (live channels, videos and clips) and Mixcloud. Spotify, Apple Music, Deezer and Tidal songs play the matching track from YouTube Music, and their artist links queue the artist's top 10 songs. It also plays internet radio with /station, podcasts with /podcast, and direct links to audio files, Icecast or SHOUTcast streams and M3U or PLS radios. Tidal mixes and DRM-protected Vimeo videos don't play.",
  },
  {
    id: "free",
    question: "Is Bypass really free?",
    answer:
      "Yes. Playing music from YouTube, queue management, volume control, lyrics, and every core command are free with no time limit. Premium features are optional and unlocked through Patreon.",
  },
  {
    id: "modules",
    question: "Does Bypass do more than music?",
    answer:
      "Yes, music comes first and the rest is optional. Feature modules add moderation (ban, kick, timeout and warnings with numbered cases and a mod log), an economy whose coins have no cash value, server ranks and leaderboards, tickets, giveaways, a starboard, invite counts, temporary voice rooms, AI characters with /talk, and music games in a Discord Activity with /game. Admins turn any module off with /settings modules or on the dashboard.",
  },
  {
    id: "founder",
    question: "What premium features do I get as a Founder?",
    answer:
      "Founders get 24/7 mode so the bot stays in the channel, 256 kbps audio, a priority queue that plays up to 10 of their songs at a time before other listeners' waiting songs, a queue of up to 1,000 songs on servers whose limit is 500 or more, up to 500 saved playlists, songs that play to the end even when a server caps song length, the perks in every server they use Bypass in, and the Founders role in the support server.",
  },
  {
    id: "patreon",
    question: "How does the Patreon integration work?",
    answer:
      "Subscribe on Patreon and connect your Discord account in your Patreon settings. Bypass syncs your patron status automatically and unlocks premium features. Run /premium link in the server you want to upgrade.",
  },
  {
    id: "founderLimit",
    question: "Why is the Founder tier limited to 50 spots?",
    answer:
      "The Founder tier is an early supporter tier with pricing locked forever at $3 per month. It is capped at 50 spots to keep a small community of early supporters who help shape what Bypass builds next.",
  },
  {
    id: "multiServer",
    question: "Can I use the bot on multiple servers?",
    answer:
      "Yes. The free version works on any server where Bypass is added. Premium is tied to your Discord account and can be linked to your servers with /premium link.",
  },
  {
    id: "languages",
    question: "What languages does Bypass support?",
    answer:
      "Bypass is localized in 28 languages, including English, Spanish, French, German, Japanese, Korean, Chinese, Portuguese, Russian, and Arabic. Each member sees the bot in their own Discord language; server admins can pick one language for everyone with /language.",
  },
  {
    id: "noAudio",
    question: "The bot is not playing audio. What should I do?",
    answer:
      "Make sure the bot can connect and speak in your voice channel, and that you are in a voice channel before running /play. If it still stays silent, run /stop and then /play again, or ask in the support server.",
  },
];
