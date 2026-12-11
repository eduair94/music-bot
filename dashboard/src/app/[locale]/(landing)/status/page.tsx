/**
 * Public status page: one row per Bypass player, from the heartbeats each bot
 * process writes to Redis every 20 seconds (services/telemetry.ts).
 */

import AutoRefresh from "@/components/landing/AutoRefresh";
import { compactNumber } from "@/components/landing/numbers";
import SectionHeader from "@/components/landing/SectionHeader";
import { Link } from "@/i18n/navigation";
import { LOCALE_INFO, type Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { getPublicStats } from "@/lib/public-stats";
import { type PlayerState, type PublicStats } from "@/lib/public-stats-shape";
import { GITHUB_ISSUES_URL } from "@/lib/site";
import { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { FaDiscord } from "react-icons/fa";
import { social } from "@/lib/seo";

export const revalidate = 30;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "landing.status.meta" });
  const description = t("description");
  const card = social({ locale, title: t("ogTitle"), description, url: localizedPath(locale, "/status") });
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/status"),
    ...card,
    openGraph: { ...card.openGraph, locale: LOCALE_INFO[locale].og },
  };
}

const LED: Record<PlayerState, string> = { online: "led", stale: "led led--amber", offline: "led led--off" };

type StatusT = Awaited<ReturnType<typeof getTranslations<"landing.status">>>;

function headline(t: StatusT, stats: PublicStats | null): string {
  if (!stats) return t("headline.unavailable");
  const total = stats.players.length;
  if (stats.online === total) return total === 1 ? t("headline.online") : t("headline.allOnline");
  if (stats.online === 0) return t("headline.offline");
  return t("headline.partial", { online: stats.online, total });
}

function ago(t: StatusT, sec: number | null): string {
  if (sec === null) return t("ago.never");
  if (sec < 60) return t("ago.seconds", { count: sec });
  if (sec < 3600) return t("ago.minutes", { count: Math.floor(sec / 60) });
  return t("ago.hours", { count: Math.floor(sec / 3600) });
}

/** "3d 4h", "5h 12m", "8m": time since an ISO instant (uptimeLabel, translated units). */
function uptime(t: StatusT, startedAt: string | null, now: number): string {
  if (!startedAt) return "—";
  const sec = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  if (days > 0) return t("uptime.days", { days, hours });
  if (hours > 0) return t("uptime.hours", { hours, minutes });
  return t("uptime.minutes", { minutes });
}

const th = "console-label px-4 py-3 font-normal whitespace-nowrap";
const td = "px-4 py-3.5 md:whitespace-nowrap";
const num = "font-mono tabular-nums";

export default async function StatusPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations("landing.status");
  const tl = await getTranslations("landing");
  const format = await getFormatter();
  const stats = await getPublicStats();
  const now = stats ? Date.parse(stats.generatedAt) : Date.now();
  const compact = (n: number) => compactNumber(format, n);

  /** ", on Nov 28, 2026" for the record's note; without the date when unknown. */
  const recordNote = (iso: string | null) => {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return t("reach.record.note");
    const date = format.dateTime(d, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return t("reach.record.noteDated", { date });
  };

  return (
    <div>
      <AutoRefresh seconds={30} />

      <section className="page-intro" aria-labelledby="status-title">
        <div className="shell-wide">
          <SectionHeader
            as="h1"
            id="status-title"
            title={headline(t, stats)}
            lede={
              stats
                ? t.rich("lede", {
                    time: format.dateTime(now, {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                      hourCycle: "h23",
                      timeZone: "UTC",
                    }),
                    num: (chunks) => <span className={`${num} text-cream`}>{chunks}</span>,
                  })
                : t("ledeUnavailable")
            }
          />

          {stats && (
            <div className="rounded-[4px] border border-ink bg-paper px-4 md:px-0">
              <table className="stack-table w-full text-left text-sm">
                <caption className="sr-only">{t("caption")}</caption>
                <thead className="border-b border-line">
                  <tr>
                    <th scope="col" className={th}>{t("columns.player")}</th>
                    <th scope="col" className={th}>{t("columns.status")}</th>
                    <th scope="col" className={`${th} text-right`}>{t("columns.latency")}</th>
                    <th scope="col" className={`${th} text-right`}>{t("columns.servers")}</th>
                    <th scope="col" className={`${th} text-right`}>{t("columns.playing")}</th>
                    <th scope="col" className={`${th} text-right`}>{t("columns.runningFor")}</th>
                    <th scope="col" className={`${th} text-right`}>{t("columns.lastHeartbeat")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {stats.players.map((p) => (
                    <tr key={p.instance}>
                      <th scope="row" className={`${td} font-medium text-cream`}>{p.name}</th>
                      <td className={td} data-label={t("columns.status")}>
                        <span className="inline-flex items-center gap-2.5 text-dune">
                          <span className={LED[p.state]} aria-hidden="true" />
                          {t(`states.${p.state}`)}
                        </span>
                      </td>
                      <td className={`${td} ${num} text-right text-dune`} data-label={t("columns.latency")}>
                        {p.pingMs === null ? "—" : t("latency", { ms: p.pingMs })}
                      </td>
                      <td className={`${td} ${num} text-right text-dune`} data-label={t("columns.servers")}>{compact(p.servers)}</td>
                      <td className={`${td} ${num} text-right text-dune`} data-label={t("columns.playing")}>{p.state === "online" ? p.playing : "—"}</td>
                      <td className={`${td} ${num} text-right text-dune`} data-label={t("columns.runningFor")}>
                        {p.state === "offline" ? "—" : uptime(t, p.startedAt, now)}
                      </td>
                      <td className={`${td} ${num} text-right text-dune`} data-label={t("columns.lastHeartbeat")}>{ago(t, p.lastSeenSec)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {stats && (
        <section className="section-y bg-panel/40 border-y border-line" aria-labelledby="reach-title">
          <div className="shell-wide">
            <h2 id="reach-title" className="font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-cream">
              {t("reach.title")}
            </h2>
            <dl className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { key: "servers", label: t("reach.servers.label"), value: stats.servers, note: t("reach.servers.note") },
                { key: "members", label: t("reach.members.label"), value: stats.members, note: t("reach.members.note") },
                ...(stats.songsPlayed !== null
                  ? [
                      {
                        key: "songsPlayed",
                        label: t("reach.songsPlayed.label"),
                        value: stats.songsPlayed,
                        note: t("reach.songsPlayed.note"),
                      },
                    ]
                  : []),
                {
                  key: "voiceLive",
                  label: t("reach.voiceLive.label"),
                  value: stats.playingNow,
                  note: t("reach.voiceLive.note"),
                },
                {
                  key: "listeningNow",
                  label: t("reach.listeningNow.label"),
                  value: stats.listenersNow,
                  note: t("reach.listeningNow.note"),
                },
                ...(stats.peakVoiceChannels
                  ? [
                      {
                        key: "record",
                        label: t("reach.record.label"),
                        value: stats.peakVoiceChannels,
                        note: recordNote(stats.peakVoiceChannelsAt),
                      },
                    ]
                  : []),
                ...(stats.listeningHours
                  ? [
                      {
                        key: "hoursListened",
                        label: t("reach.hoursListened.label"),
                        value: stats.listeningHours,
                        note: t("reach.hoursListened.note"),
                      },
                    ]
                  : []),
              ].map((item) => (
                <div key={item.key} className="border-t border-line pt-5">
                  <dt className="console-label">{item.label}</dt>
                  <dd className={`mt-2 ${num} text-2xl text-cream`}>{compact(item.value)}</dd>
                  <dd className="mt-2 text-sm text-dust leading-relaxed text-pretty">{item.note}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}

      <section className="section-y" aria-labelledby="report-title">
        <div className="shell-wide">
          <h2 id="report-title" className="font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-cream">
            {t("reportTitle")}
          </h2>
          <p className="mt-4 max-w-[38rem] text-lg text-dune leading-relaxed text-pretty">{t("reportBody")}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/support"
              prefetch={false}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-amber px-5 text-sm font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-4 w-4" aria-hidden="true" />
              {tl("joinSupport")}
            </Link>
            <a
              href={GITHUB_ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60"
            >
              {t("reportBug")}
              <span className="sr-only"> {t("reportBugSr")}</span>
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
