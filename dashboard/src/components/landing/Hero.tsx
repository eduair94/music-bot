import NowPlayingMock from "@/components/landing/NowPlayingMock";
import { compactNumber } from "@/components/landing/numbers";
import { COMMAND_COUNT, EFFECT_COUNT } from "@/data/commands";
import { Link } from "@/i18n/navigation";
import { type PublicStats, type VoicePromo, voicePromo } from "@/lib/public-stats-shape";
import { useFormatter, useTranslations } from "next-intl";
import { FaDiscord } from "react-icons/fa";

/** Product facts anyone can check. Audience numbers are never hardcoded: LiveReach reads them live. */
const FACTS = [
  { id: "audio", count: undefined },
  { id: "commands", count: COMMAND_COUNT },
  { id: "effects", count: EFFECT_COUNT },
  { id: "free", count: undefined },
] as const;

const figure = "font-mono tabular-nums text-cream";
// Numbers read as data, in mono; words stay in the text face.
const num = (chunks: React.ReactNode) => <span className={figure}>{chunks}</span>;
const word = (chunks: React.ReactNode) => <span className="font-medium text-cream">{chunks}</span>;

/** Listening hours are counted from 2026-11-28; the hero shows them once the figure means something. */
const LISTENING_HOURS_MIN = 100;

const VOICE_KEY = {
  "live-channels": "liveChannels",
  "live-listeners": "liveListeners",
  "record-channels": "recordChannels",
  "record-listeners": "recordListeners",
} as const;

/** Wording per promoted voice figure; the value is always at least VOICE_PROMO_MIN, so plurals are safe. */
function VoiceFigure({ promo }: { promo: VoicePromo }) {
  const t = useTranslations("landing.hero.voice");
  const format = useFormatter();
  return <>{t.rich(VOICE_KEY[promo.kind], { count: promo.value, value: compactNumber(format, promo.value), num })}</>;
}

/**
 * Live reach, read from the bots' Redis heartbeats (see lib/public-stats.ts).
 * Rendered only when the numbers are available; never a placeholder.
 */
function LiveReach({ stats }: { stats: PublicStats }) {
  const t = useTranslations("landing.hero.live");
  const format = useFormatter();
  const figureOf = (n: number) => ({ count: n, value: compactNumber(format, n), num });
  // Same grid as the facts list below, so the two rows share columns at every width.
  const allDown = stats.online === 0;
  const voice = voicePromo(stats);
  return (
    <ul
      className="rise rise-4 mt-10 grid grid-cols-2 items-center gap-y-2 text-sm text-dune sm:flex sm:flex-wrap sm:gap-x-7 lg:grid xl:flex"
      role="list"
      aria-label={t("label")}
    >
      <li>{t.rich("servers", figureOf(stats.servers))}</li>
      <li>{t.rich("members", figureOf(stats.members))}</li>
      {stats.songsPlayed ? <li>{t.rich("songsPlayed", figureOf(stats.songsPlayed))}</li> : null}
      {voice ? (
        <li>
          <VoiceFigure promo={voice} />
        </li>
      ) : null}
      {stats.listeningHours !== null && stats.listeningHours >= LISTENING_HOURS_MIN ? (
        <li>{t.rich("hoursListened", figureOf(stats.listeningHours))}</li>
      ) : null}
      <li className="flex items-center gap-2.5">
        <span className={allDown ? "led led--off" : "led"} aria-hidden="true" />
        <Link
          href="/status"
          prefetch={false}
          className="underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber"
        >
          {allDown ? t("offline") : t("liveStatus")}
        </Link>
      </li>
    </ul>
  );
}

export default function Hero({ stats }: { stats?: PublicStats | null }) {
  const t = useTranslations("landing.hero");
  const tl = useTranslations("landing");
  const live = stats && stats.servers > 0 ? stats : null;
  return (
    <section
      className="relative border-b border-line pt-32 pb-16 sm:pt-36 lg:pt-44 lg:pb-20"
      aria-labelledby="hero-title"
    >
      <div className="shell grid gap-x-8 gap-y-16 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-6">
          <h1
            id="hero-title"
            className="font-display font-bold text-[clamp(3rem,6.4vw,5.5rem)] leading-[0.95] tracking-[-0.035em]"
          >
            {t.rich("title", { br: () => <br /> })}
          </h1>

          <p className="rise rise-2 mt-8 max-w-[34rem] text-lg md:text-xl text-dune leading-relaxed text-pretty">
            {t("lede")}
          </p>

          <div className="rise rise-3 mt-10 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/invite?ref=site-hero"
              prefetch={false}
              data-track-location="hero"
              className="inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              {tl("addToDiscord")}
            </Link>
            <a
              href="#features"
              className="inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60"
            >
              {t("exploreFeatures")}
            </a>
          </div>

          {live && <LiveReach stats={live} />}

          {/* Two by two until xl: at lg the half-width column is too narrow for one line. */}
          <ul
            className={`rise rise-4 ${live ? "mt-4" : "mt-10"} grid grid-cols-2 gap-y-2 text-sm text-dune sm:flex sm:flex-wrap sm:gap-x-7 lg:grid xl:flex`}
            role="list"
            aria-label={t("atAGlance")}
          >
            {FACTS.map((fact) => (
              <li key={fact.id}>{t.rich(`facts.${fact.id}`, { count: fact.count ?? 0, num, word })}</li>
            ))}
          </ul>
        </div>

        <figure className="rise rise-5 lg:col-span-6">
          <NowPlayingMock />
          <figcaption className="mt-4 max-w-[32rem] text-sm text-dust leading-relaxed text-pretty">
            {t.rich("caption", {
              lead: (chunks) => <span className="text-cream">{chunks}</span>,
              code: (chunks) => <code className="font-mono text-dune">{chunks}</code>,
            })}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
