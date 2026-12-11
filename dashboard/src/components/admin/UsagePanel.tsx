"use client";

import { AreaChart, type AreaPoint } from "@/components/insights/AreaChart";
import type { UsageReport, UsageSeriesPoint } from "@/lib/admin/usage";
import { USAGE_WINDOWS } from "@/lib/admin/usage";
import { relTime } from "@/lib/admin/format";
import { useMemo, useState } from "react";
import { CHART, Chip, Label, Loader, Panel, Unavailable } from "./ui";
import { usePolling } from "./usePolling";

/**
 * Who actually uses Bypass: active servers, active users (command users, song
 * requesters and listeners), voice channels and listening time. Data from
 * GET /api/admin/usage (Redis usage tracker + Mongo `metricssnapshots`).
 */

type Series = "activeGuilds" | "activeUsers" | "listeners" | "peakVoiceChannels" | "plays";
const SERIES: { key: Series; label: string; title: string }[] = [
  { key: "activeGuilds", label: "servers", title: "Active servers per day" },
  { key: "activeUsers", label: "users", title: "Active users per day" },
  { key: "listeners", label: "listeners", title: "Listeners per day" },
  { key: "peakVoiceChannels", label: "voice peak", title: "Most voice channels at once, per day" },
  { key: "plays", label: "songs", title: "Songs started per day" },
];
// signal green for people, amber for live voice, dune for songs.
const ACCENT: Record<Series, string> = {
  activeGuilds: CHART.good,
  activeUsers: CHART.good,
  listeners: CHART.good,
  peakVoiceChannels: CHART.main,
  plays: CHART.muted,
};

function Stat({ label, value, sub, live }: { label: string; value: string; sub?: string; live?: boolean }) {
  return (
    <div className="console-panel rounded-xl p-4">
      <div className="console-label flex items-center gap-2">
        {live && <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber" aria-hidden="true" />}
        {label}
      </div>
      <div className="stat-readout text-2xl md:text-3xl font-bold text-cream mt-1.5">{value}</div>
      {sub && <div className="text-xs mt-1 font-mono text-dust">{sub}</div>}
    </div>
  );
}

const n = (v: number | null | undefined) => (typeof v === "number" ? v.toLocaleString() : "—");

function hoursLabel(minutes: number | null | undefined): string {
  if (typeof minutes !== "number") return "—";
  if (minutes < 60) return `${minutes} min`;
  return `${(minutes / 60).toFixed(minutes < 600 ? 1 : 0)} h`;
}

function dayLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

export function UsagePanel() {
  const [days, setDays] = useState<number>(30);
  const [series, setSeries] = useState<Series>("activeUsers");
  const { data, error, loading } = usePolling<UsageReport>(`/api/admin/usage?days=${days}`, 60_000);

  const chart: AreaPoint[] = useMemo(
    () => (data ? data.series.map((p: UsageSeriesPoint) => ({ label: p.date.slice(5), value: p[series] ?? 0 })) : []),
    [data, series]
  );

  if (loading && !data) return <Loader />;
  if (!data) return <Unavailable what={`Usage data${error ? ` (${error})` : ""}`} />;

  const a = data.actives;
  const liveSinceDay = dayLabel(data.liveSince);
  const hasEventsDays = data.series.some((p) => p.source === "events");
  const empty = data.series.every((p) => p.source === null);
  const current = SERIES.find((s) => s.key === series) ?? SERIES[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {data.liveSince ? (
            <Chip tone="signal" title="The usage tracker samples voice channels every minute on every Bypass instance">
              listeners tracked since {liveSinceDay}
            </Chip>
          ) : (
            <Chip tone="dust">tracker not running yet</Chip>
          )}
          {!data.sources.redis && <Chip tone="clip">live numbers unavailable (Redis)</Chip>}
          {!data.sources.mongo && <Chip tone="clip">history unavailable (Mongo)</Chip>}
        </div>
        <div className="flex gap-1" role="group" aria-label="Window">
          {USAGE_WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setDays(w)}
              aria-pressed={days === w}
              className={`px-2.5 py-1 rounded-md font-mono text-[11px] uppercase tracking-wider border ${
                days === w ? "border-amber/60 text-amber bg-amber/10" : "border-line text-dust hover:text-cream"
              }`}
            >
              {w}d
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Stat
          live
          label="Voice channels now"
          value={n(data.live?.voiceChannels)}
          sub={data.live ? `${data.live.listeners} listening · ${data.live.online} bots online` : "heartbeats unavailable"}
        />
        <Stat label="Active servers" value={n(a?.today.guilds)} sub={a ? `today · ${a.d7.guilds} 7d · ${a.d30.guilds} 30d` : undefined} />
        <Stat label="Active users" value={n(a?.today.users)} sub={a ? `today · ${a.d7.users} 7d · ${a.d30.users} 30d` : undefined} />
        <Stat label="Listeners" value={n(a?.today.listeners)} sub={a ? `today · ${a.d7.listeners} 7d · ${a.d30.listeners} 30d` : undefined} />
        <Stat
          label="Record"
          value={n(data.peak?.voiceChannels)}
          sub={data.peak?.voiceChannelsAt ? `voice channels at once · ${relTime(data.peak.voiceChannelsAt)}` : "voice channels at once"}
        />
        <Stat
          label={`Listened · ${data.days}d`}
          value={hoursLabel(data.window.listeningMinutes)}
          sub={`${hoursLabel(data.totals?.listeningMinutes)} lifetime · ${data.window.voiceSessions} sessions`}
        />
      </div>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <Label>{current.title}</Label>
          <div className="flex flex-wrap gap-1">
            {SERIES.map((s) => (
              <button
                key={s.key}
                onClick={() => setSeries(s.key)}
                aria-pressed={series === s.key}
                className={`px-2.5 py-1 rounded-md font-mono text-[11px] uppercase tracking-wider border ${
                  series === s.key ? "border-amber/60 text-amber bg-amber/10" : "border-line text-dust hover:text-cream"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        {empty ? (
          <p className="text-sm text-dune font-mono py-10 text-center">
            No usage recorded in this window yet. The bot rolls the day&apos;s numbers in hourly.
          </p>
        ) : (
          <AreaChart data={chart} height={200} accent={ACCENT[series]} />
        )}
        <p className="mt-3 text-xs text-dust font-mono leading-relaxed">
          Active = played music or ran a command that UTC day. Users = command users, song requesters and listeners, each
          person once.
          {hasEventsDays && liveSinceDay
            ? ` Days before ${liveSinceDay} are rebuilt from the command log: no listeners or voice peaks.`
            : ""}
          {a ? ` Monthly actives (30d): ${a.d30.guilds} servers, ${a.d30.users} users.` : ""}
        </p>
      </Panel>
    </div>
  );
}
