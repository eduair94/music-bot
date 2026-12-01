import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { LANGUAGE_COUNT } from "@/lib/site";
import { useTranslations } from "next-intl";

type FeatureId = "multiSource" | "playlists" | "charts" | "filters" | "queue" | "autoplay" | "volume" | "nowPlaying" | "lyrics" | "languages" | "songStats" | "premium";

/** Title and description come from landing.features.items.<id>. */
interface Feature {
  id: FeatureId;
  commands: string[];
  isNew?: boolean;
}

const features: Feature[] = [
  {
    id: "multiSource",
    commands: ["/play <song or URL>"],
  },
  {
    id: "playlists",
    commands: ["/play <playlist URL>"],
  },
  {
    id: "charts",
    commands: ["/charts", "/charts country:Argentina chart:Viral 50"],
    isNew: true,
  },
  {
    id: "filters",
    commands: ["/effects bassboost", "/effects 8d", "/effects nightcore"],
  },
  {
    id: "queue",
    commands: ["/queue", "/shuffle", "/move"],
  },
  {
    id: "autoplay",
    commands: ["/autoplay", "/radio <song>"],
    isNew: true,
  },
  {
    id: "volume",
    commands: ["/volume [0-100]"],
  },
  {
    id: "nowPlaying",
    commands: ["/nowplaying"],
  },
  {
    id: "lyrics",
    commands: ["/lyrics"],
  },
  {
    id: "languages",
    commands: ["/language"],
  },
  {
    id: "songStats",
    commands: ["/songinfo"],
    isNew: true,
  },
  {
    id: "premium",
    commands: ["/premium link"],
  },
];

export default function Features() {
  const t = useTranslations("landing.features");
  return (
    <section id="features" className="pt-20 pb-24 lg:pt-24 lg:pb-32" aria-labelledby="features-title">
      <div className="shell">
        <SectionHeader
          id="features-title"
          title={t("title")}
          lede={t("lede")}
        />

        {/* Each item is a three-row subgrid (title, description, commands), so the
            rules, descriptions and command lines of a row start on the same lines. */}
        <ul className="grid gap-x-8 gap-y-8 sm:grid-cols-2 sm:gap-y-10 lg:grid-cols-3" role="list">
          {features.map((feature) => (
            <li
              key={feature.id}
              className="row-span-3 grid grid-rows-subgrid gap-y-0 border-t border-line pt-5 sm:pt-6"
            >
              <h3 className="flex items-baseline gap-3 font-display text-xl font-semibold text-cream">
                {t(`items.${feature.id}.title`, { count: LANGUAGE_COUNT })}{" "}
                {feature.isNew && <span className="font-sans text-xs font-medium text-signal">{t("new")}</span>}
              </h3>
              <p className="mt-2 max-w-[38ch] text-[0.9375rem] text-dune leading-relaxed text-pretty">
                {t(`items.${feature.id}.description`, { count: LANGUAGE_COUNT })}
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
