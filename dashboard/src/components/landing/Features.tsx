import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { LANGUAGE_COUNT } from "@/lib/site";
import { useTranslations } from "next-intl";

type MusicFeatureId = "multiSource" | "playlists" | "charts" | "filters" | "queue" | "autoplay" | "dj" | "nowPlaying" | "lyrics" | "languages" | "songStats" | "premium";
type ModuleFeatureId = "moderation" | "economy" | "community" | "serverTools" | "games" | "characters";
type FeatureId = MusicFeatureId | ModuleFeatureId;

/** Title and description come from landing.features.items.<id>. */
interface Feature {
  id: FeatureId;
  commands: string[];
  isNew?: boolean;
}

/** Music first: the bot's core, in the order people reach for it. */
const musicFeatures: Feature[] = [
  {
    id: "multiSource",
    commands: ["/play <song or URL>", "/station"],
    isNew: true,
  },
  {
    id: "playlists",
    commands: ["/play <playlist URL>"],
  },
  {
    id: "charts",
    commands: ["/charts", "/charts country:Argentina chart:Viral 50"],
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
  },
  {
    id: "dj",
    commands: ["/dj mode", "/skip force", "/settings crossfade"],
    isNew: true,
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
  },
  {
    id: "premium",
    commands: ["/premium link"],
  },
];

/**
 * The optional feature modules (modules/registry.ts), each one a switch in
 * /settings modules and the dashboard. Claims stay inside what each module's
 * commands do; /imagine image is left out until an image key is live.
 */
const moduleFeatures: Feature[] = [
  { id: "moderation", commands: ["/ban", "/warn", "/mod lockdown"] },
  { id: "economy", commands: ["/daily", "/fish", "/eco market"] },
  { id: "community", commands: ["/rank", "/leaderboard", "/match"] },
  { id: "serverTools", commands: ["/ticket panel", "/giveaway start", "/room setup"] },
  { id: "games", commands: ["/game"] },
  { id: "characters", commands: ["/talk", "/character create", "/imagine song"] },
];

/** Each item is a three-row subgrid (title, description, commands), so the
    rules, descriptions and command lines of a row start on the same lines. */
function FeatureList({ features, heading: Heading = "h3" }: { features: Feature[]; heading?: "h3" | "h4" }) {
  const t = useTranslations("landing.features");
  return (
    <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2 sm:gap-y-10 lg:grid-cols-3" role="list">
      {features.map((feature) => (
        <li
          key={feature.id}
          className="row-span-3 grid grid-rows-subgrid gap-y-0 border-t border-line pt-4 sm:pt-6"
        >
          <Heading className="flex items-baseline gap-3 font-display text-xl font-semibold text-cream">
            {t(`items.${feature.id}.title`, { count: LANGUAGE_COUNT })}{" "}
            {feature.isNew && <span className="font-sans text-xs font-medium text-signal">{t("new")}</span>}
          </Heading>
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
  );
}

export default function Features() {
  const t = useTranslations("landing.features");
  return (
    <section id="features" className="section-y" aria-labelledby="features-title">
      <div className="shell-wide">
        <SectionHeader
          id="features-title"
          title={t("title")}
          lede={t("lede")}
        />

        <FeatureList features={musicFeatures} />

        {/* Beyond music: the same list, under its own heading, after the music. */}
        <div className="mt-16 grid gap-x-8 gap-y-3 border-t-2 border-ink pt-6 lg:mt-20 lg:grid-cols-12 lg:items-end">
          <h3 id="features-modules-title" className="bill ink-print flex items-baseline gap-3 text-balance text-[clamp(1.75rem,3.4vw,2.75rem)] lg:col-span-8">
            {t("modulesTitle")}
            <span className="font-sans text-xs font-medium normal-case tracking-normal text-signal">{t("new")}</span>
          </h3>
          <p className="max-w-[34rem] text-[0.9375rem] leading-relaxed text-ink-2 text-pretty lg:col-span-4 lg:col-start-9">
            {t("modulesLede")}
          </p>
        </div>
        <div className="mt-8">
          <FeatureList features={moduleFeatures} heading="h4" />
        </div>
      </div>
    </section>
  );
}
