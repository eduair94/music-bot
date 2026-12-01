import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { LANGUAGE_COUNT } from "@/lib/site";

interface Feature {
  title: string;
  description: string;
  commands: string[];
  isNew?: boolean;
}

const features: Feature[] = [
  {
    title: "Multi-Source Playback",
    description: "Play music from YouTube, Spotify, SoundCloud, Apple Music and Deezer. Spotify, Apple Music and Deezer songs play the official album audio, matched on YouTube Music.",
    commands: ["/play <song or URL>"],
  },
  {
    title: "Playlist Support",
    description: "Add whole playlists and albums from YouTube, Spotify, Apple Music or Deezer, cover art included.",
    commands: ["/play <playlist URL>"],
  },
  {
    title: "Spotify Charts",
    description: "Today's Spotify Top 50 or Viral 50 of 72 countries, or Global, playing in your voice channel with one command.",
    commands: ["/charts", "/charts country:Argentina chart:Viral 50"],
    isNew: true,
  },
  {
    title: "Audio Filters",
    description: "Bass boost, nightcore, 8D audio, vaporwave, tremolo, and more. Stack them on the live stream.",
    commands: ["/effects bassboost", "/effects 8d", "/effects nightcore"],
  },
  {
    title: "Queue Management",
    description: "Full queue control: shuffle, sort, move, swap, reverse, remove duplicates, and more.",
    commands: ["/queue", "/shuffle", "/move"],
  },
  {
    title: "Autoplay & Radio",
    description: "When the queue ends, related songs keep playing. Or start an endless station from one song.",
    commands: ["/autoplay", "/radio <song>"],
    isNew: true,
  },
  {
    title: "Volume Control",
    description: "Fine-tune the volume from 0 to 100. Admins can set server-wide defaults and limits.",
    commands: ["/volume [0-100]"],
  },
  {
    title: "Now Playing",
    description: "A live player card under every song: pause, skip, loop, shuffle, volume, autoplay, queue and lyrics buttons that never time out.",
    commands: ["/nowplaying"],
  },
  {
    title: "Lyrics Display",
    description: "Song lyrics delivered right in Discord. Sing along to whatever is playing.",
    commands: ["/lyrics"],
  },
  {
    title: `${LANGUAGE_COUNT} Languages`,
    description: `Fully localized in ${LANGUAGE_COUNT} languages including English, Spanish, Japanese, French, and Arabic.`,
    commands: ["/language"],
  },
  {
    title: "Song Stats",
    description: "Spotify plays, the artist's monthly listeners, BPM, key, writers, producers and the next concert for any song.",
    commands: ["/songinfo"],
    isNew: true,
  },
  {
    title: "Premium Features",
    description: "Unlock higher bitrate, custom identity, and exclusive features with Patreon support.",
    commands: ["/premium link"],
  },
];

export default function Features() {
  return (
    <section id="features" className="pt-20 pb-24 lg:pt-24 lg:pb-32" aria-labelledby="features-title">
      <div className="shell">
        <SectionHeader
          id="features-title"
          title="Every control your server actually uses."
          lede="No filler commands. Each module is built for the way communities listen together — fast, predictable, and loud."
        />

        {/* Each item is a three-row subgrid (title, description, commands), so the
            rules, descriptions and command lines of a row start on the same lines. */}
        <ul className="grid gap-x-8 gap-y-8 sm:grid-cols-2 sm:gap-y-10 lg:grid-cols-3" role="list">
          {features.map((feature) => (
            <li
              key={feature.title}
              className="row-span-3 grid grid-rows-subgrid gap-y-0 border-t border-line pt-5 sm:pt-6"
            >
              <h3 className="flex items-baseline gap-3 font-display text-xl font-semibold text-cream">
                {feature.title}{" "}
                {feature.isNew && <span className="font-sans text-xs font-medium text-signal">New</span>}
              </h3>
              <p className="mt-2 max-w-[38ch] text-[0.9375rem] text-dune leading-relaxed text-pretty">
                {feature.description}
              </p>
              <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 font-mono text-sm text-cream/80">
                {feature.commands.map((command) => (
                  <CommandText key={command}>{command}</CommandText>
                ))}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
