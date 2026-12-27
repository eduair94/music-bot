import { compactNumber } from "@/components/landing/numbers";
import { Link } from "@/i18n/navigation";
import { type PlayerStatus, type PublicStats, voicePromo } from "@/lib/public-stats-shape";
import { useFormatter, useTranslations } from "next-intl";
import { FLEET_FREE_INSTANCES, instanceName } from "../../../../shared/fleet";

/** Stage inks, in fleet order: the same colour a bot wears on the panel's Fleet. */
const STAGE_BG = ["bg-stage-1", "bg-stage-2", "bg-stage-3", "bg-stage-4"] as const;

/** Listening hours are counted from 2026-11-28; shown once the figure means something. */
const LISTENING_HOURS_MIN = 100;

const VOICE_KEY = {
  "live-channels": "liveChannels",
  "live-listeners": "liveListeners",
  "record-channels": "recordChannels",
  "record-listeners": "recordListeners",
} as const;

/** One bot's line on the bill, read from its heartbeat; nothing when the numbers are unavailable. */
function StageState({ player }: { player: PlayerStatus | undefined }) {
  const t = useTranslations("landing.stages.state");
  if (!player) return null;
  const on = player.state === "online";
  return (
    <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-ink-2">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${on ? "bg-signal" : "dashed text-ink-3"}`} aria-hidden="true" />
      {on && player.playing > 0 ? t("playing", { count: player.playing }) : on ? t("online") : t("offline")}
    </p>
  );
}

/** The ink strip under the stages: live reach from the bots' Redis heartbeats, never a placeholder. */
function LiveStrip({ stats }: { stats: PublicStats }) {
  const t = useTranslations("landing.hero.live");
  const tv = useTranslations("landing.hero.voice");
  const format = useFormatter();
  const num = (chunks: React.ReactNode) => (
    // Sized to the phone: half its width holds "103,7 тыс."
    <span className="clock block text-[clamp(1.75rem,9vw,2.75rem)] leading-none text-stock sm:text-[3.25rem]">{chunks}</span>
  );
  const figureOf = (n: number) => ({ count: n, value: compactNumber(format, n), num });
  const voice = voicePromo(stats);
  const allDown = stats.online === 0;
  const items: React.ReactNode[] = [
    t.rich("servers", figureOf(stats.servers)),
    t.rich("members", figureOf(stats.members)),
  ];
  if (stats.songsPlayed) items.push(t.rich("songsPlayed", figureOf(stats.songsPlayed)));
  if (voice) items.push(tv.rich(VOICE_KEY[voice.kind], { count: voice.value, value: compactNumber(format, voice.value), num }));
  if (stats.listeningHours !== null && stats.listeningHours >= LISTENING_HOURS_MIN) items.push(t.rich("hoursListened", figureOf(stats.listeningHours)));
  return (
    <div className="mt-10 bg-ink text-stock">
      <ul className="grid grid-cols-2 gap-px bg-stock/20 sm:grid-cols-3 lg:flex" aria-label={t("label")}>
        {items.map((item, i) => (
          <li key={i} className="bg-ink px-5 py-5 text-[15px] font-medium text-stock/85 lg:flex-1">
            {item}
          </li>
        ))}
        <li className="flex items-end bg-ink px-5 py-5 lg:flex-1">
          <Link
            href="/status"
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-2.5 text-[15px] font-semibold text-stock underline decoration-stock/50 underline-offset-4 hover:decoration-stock"
          >
            <span className={`h-2.5 w-2.5 rounded-full ${allDown ? "bg-now" : "bg-stage-4"}`} aria-hidden="true" />
            {allDown ? t("offline") : t("liveStatus")}
          </Link>
        </li>
      </ul>
    </div>
  );
}

/**
 * "Four free bots. One per voice channel." The fleet as the bill prints it:
 * one stage per bot, its live state, and a link that adds that bot.
 */
export default function Stages({ stats }: { stats?: PublicStats | null }) {
  const t = useTranslations("landing.stages");
  const live = stats && stats.servers > 0 ? stats : null;
  const instances = Array.from({ length: FLEET_FREE_INSTANCES }, (_, i) => i + 1);
  return (
    <section id="stages" aria-labelledby="stages-title" className="pb-8 lg:pb-12">
      <div className="shell-wide">
        <div className="flex items-center gap-5">
          <span className="hidden h-0.5 flex-1 bg-ink sm:block" aria-hidden="true" />
          <h2 id="stages-title" className="bill ink-print text-center text-[clamp(1.875rem,3vw,2.75rem)] text-balance">
            {t("title")}
          </h2>
          <span className="hidden h-0.5 flex-1 bg-ink sm:block" aria-hidden="true" />
        </div>
        <ul className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-6">
          {instances.map((n, i) => (
            <li
              key={n}
              // Printed onto the bill one stage after another, like the panel's Fleet.
              className="print-pull relative flex flex-col border-2 border-ink px-3.5 pb-3 pt-6 sm:px-5 sm:pb-5 sm:pt-7"
              style={{ animationDelay: `${120 + i * 110}ms` }}
            >
              <span className={`absolute -inset-x-0.5 -top-0.5 h-2.5 ${STAGE_BG[i]}`} aria-hidden="true" />
              <h3 className="bill ink-print text-[clamp(2rem,4vw,3.5rem)]">{instanceName(n)}</h3>
              <StageState player={live?.players.find((p) => p.instance === n)} />
              <p className="mt-3 hidden text-[15px] leading-relaxed text-ink-2 sm:block">{t(n === 1 ? "first" : "extra")}</p>
              {/* The whole stage is the link: a visitor from ChatGPT clicked "Bypass" twice and nothing happened (Clarity 2026-12-25). */}
              <Link
                href={n === 1 ? "/invite?ref=site-stages" : `/invite?bot=${n}&ref=site-stages`}
                prefetch={false}
                data-track-location="stages"
                className="mt-auto inline-flex min-h-11 items-center gap-2 self-start pt-4 text-[15px] font-semibold text-ink underline decoration-2 underline-offset-4 after:absolute after:inset-0 hover:decoration-[3px]"
              >
                {t("add", { name: instanceName(n) })}
              </Link>
            </li>
          ))}
        </ul>

        <p className="mx-auto mt-8 max-w-[42rem] text-center text-lg leading-relaxed text-ink-2 text-pretty">{t("lede")}</p>

        {live && <LiveStrip stats={live} />}
      </div>
    </section>
  );
}
