"use client";

/**
 * The Fleet: every Bypass bot in the server as a stage on one festival bill.
 * Songs are sets blocked out on a shared clock, sized by duration; a red NOW
 * line runs across all stages and advances in real time. Finished sets leave
 * the bill upward and the next one is printed in, ink wiping down.
 */
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Crosshair, ListPlus, MoreHorizontal, Pause, Play, Plus, SkipBack, SkipForward, Trash2, Volume2 } from "lucide-react";
import { useActivity } from "@/lib/dash/hooks";
import { useGuildLive, useTicker } from "@/lib/dash/live";
import { fmtMs, livePosition, trackMs } from "@/lib/dash/format";
import { stage } from "@/lib/dash/stages";
import type { FleetInstance, PlaybackState, Track } from "@/lib/dash/types";
import { useDashFormat } from "@/lib/dash/useFormat";
import { Link } from "@/i18n/navigation";
import { useAssistantLift } from "../assistant/lift";
import { Checklist } from "../onboarding/GettingStarted";
import { useTour } from "../onboarding/tours/useTour";
import { StageInvites, useStageInvites } from "./StageInvites";
import { useToast } from "./Toast";
import { Button, cx, IconButton, Menu, MenuItem } from "./ui";
import { useTransitionNav } from "./vt";

/** Minutes are drawn between these heights; the bill fits every queue end into view when it can. */
const MAX_PX_PER_MIN = 26;
const MIN_PX_PER_MIN = 17;
/** The set on stage always has room for its title, countdown and transport. */
const CUR_MIN_PX = 96;
const MIN = 60_000;
const toPx = (ms: number, scale: number) => (ms / MIN) * scale;
const QUEUE_END_PX = 112;

function openAdd(instance?: number) {
  window.dispatchEvent(new CustomEvent("fest:add-song", { detail: { instance } }));
}

/** Where each stage's current set started, given the live position. */
function currentStart(p: PlaybackState, now: number): number {
  return now - livePosition(p, now);
}

export function FleetBill() {
  const { fleet, me, link, send } = useGuildLive();
  const now = useTicker(1000);
  const toast = useToast();
  const t = useTranslations("dash.fleet");
  const fmt = useDashFormat();
  const scroller = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const lastUserScroll = useRef(0);
  const invites = useStageInvites();
  // The getting-started card above the bill says when it has settled, so the tour never starts while the bill moves down.
  const [checklistSettled, setChecklistSettled] = useState(false);
  const settleChecklist = useCallback(() => setChecklistSettled(true), []);
  // The bill is ready once the fleet has loaded (and the card above it has settled), and stays ready through live updates.
  useTour("fleet", { dataReady: fleet !== null && checklistSettled });

  const instances = useMemo(() => fleet?.instances ?? [], [fleet]);
  const live = instances.filter((i) => i.playback?.currentTrack);

  // Origin of the clock: two-minute tick before the earliest current set.
  const [origin, setOrigin] = useState(() => Math.floor((Date.now() - 4 * MIN) / (2 * MIN)) * 2 * MIN);
  useEffect(() => {
    const starts = live.map((i) => currentStart(i.playback!, now));
    const earliest = Math.min(now - 3 * MIN, ...starts);
    const want = Math.floor(earliest / (2 * MIN)) * 2 * MIN;
    if (want < origin || now - origin > 45 * MIN) setOrigin(want);
  }, [live, now, origin]);

  // Length of the bill: past the end of the longest queue, at least 40 minutes.
  const end = useMemo(() => {
    let last = now + 40 * MIN;
    for (const i of live) {
      const p = i.playback!;
      let t = currentStart(p, now) + trackMs(p.currentTrack);
      for (const q of p.queue) t += trackMs(q);
      last = Math.max(last, t + 14 * MIN);
    }
    return Math.min(last, origin + 4 * 60 * MIN);
  }, [live, now, origin]);

  // Fit the latest queue end (plus its dashed block) into the visible lane.
  const [laneH, setLaneH] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLaneH(el.clientHeight - HEADER_H));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const lastEnd = useMemo(() => {
    let last = 0;
    for (const i of live) {
      const p = i.playback!;
      let t = currentStart(p, now) + trackMs(p.currentTrack);
      for (const q of p.queue) t += trackMs(q);
      last = Math.max(last, t);
    }
    return last;
  }, [live, now]);
  const scale = useMemo(() => {
    if (!laneH || !lastEnd) return MAX_PX_PER_MIN;
    const minutes = (lastEnd - origin) / MIN;
    // The queue-end block (with its action row) and the on-stage stretch must both fit above the strip.
    const fit = (laneH - QUEUE_END_PX - CUR_MIN_PX - 16) / Math.max(minutes, 1);
    return Math.max(MIN_PX_PER_MIN, Math.min(MAX_PX_PER_MIN, Math.floor(fit * 2) / 2));
  }, [laneH, lastEnd, origin]);
  const px = (ms: number) => toPx(ms, scale);
  const height = px(end - origin);
  const nowY = px(now - origin);

  // Follow NOW: keep the line a fifth of the way down while following.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !follow || Date.now() - lastUserScroll.current < 6000) return;
    const target = Math.max(0, nowY - el.clientHeight * 0.2);
    if (Math.abs(el.scrollTop - target) > 2) el.scrollTo({ top: target, behavior: "smooth" });
  }, [nowY, follow]);

  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = origin; t <= end; t += 2 * MIN) out.push(t);
    return out;
  }, [origin, end]);

  if (!fleet) return null;

  const onAir = instances.filter((i) => i.playback?.isConnected).length;
  const bench = instances.filter((i) => i.inGuild && i.online && !i.playback?.isConnected).length;
  const missing = instances.filter((i) => !i.inGuild).length;
  const configured = instances.length;
  const showMore = configured < (fleet.limits.free ?? 4);

  // Managers add a missing stage through the guided run (it notices when the bot arrives); others keep the plain link.
  const invitable = new Set(invites.invitable.map((i) => i.instance));
  const onInvite = me?.isAdmin ? (inst: number) => (invitable.has(inst) ? () => invites.start([inst]) : undefined) : () => undefined;

  const control = async (inst: number, cmd: Parameters<typeof send>[1], params?: Record<string, unknown>, fail?: FailKey) => {
    const r = await send(inst, cmd, params);
    if (!r.success) toast.push({ tone: "error", title: fail ? t(`fail.${fail}`) : t("failed"), detail: r.reason || r.error });
    return r;
  };

  return (
    <div className="flex flex-col md:h-[calc(100dvh-7rem)] lg:h-[calc(100dvh-4rem)]">
      {/* Title row */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 px-4 pb-3 pt-4 sm:px-6">
        <h1 className="bill text-[52px] leading-[0.85] sm:text-[60px]">{t("title")}</h1>
        <p className="min-w-0 basis-full pb-1 text-[15px] text-ink-2 sm:basis-auto">
          {fleet.guild.name} · {t("summary.onAir", { count: onAir })} · {t("summary.bench", { count: bench })}
          {missing ? ` · ${t("summary.missing", { count: missing })}` : ""}
          <span
            className={cx("ml-3 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide", link === "live" ? "text-stage-4" : "text-ink-3")}
            title={link === "live" ? t("link.liveHint") : link === "polling" ? t("link.pollingHint") : t("link.connecting")}
          >
            <span aria-hidden className={cx("h-2 w-2 rounded-full", link === "live" ? "now-dot bg-stage-4" : "bg-ink-3")} />
            {link === "live" ? t("link.live") : link === "polling" ? t("link.polling") : t("link.connecting")}
          </span>
        </p>
        <div className="flex items-center gap-2 pb-1 sm:ml-auto">
          <Button
            variant={follow ? "ink" : "outline"}
            size="sm"
            className="max-md:hidden"
            aria-pressed={follow}
            onClick={() => {
              lastUserScroll.current = 0;
              setFollow((f) => !f);
            }}
          >
            <Crosshair size={14} /> {t("followNow")}
          </Button>
          <Button variant="ink" size="sm" onClick={() => openAdd()}>
            <Plus size={14} /> {t("addToQueue")}
          </Button>
        </div>
      </div>

      {/* Getting started: quick setup, a first song, the tour (or a /play hint for members). */}
      <Checklist invites={invites} onSettled={settleChecklist} />

      {/* Free stages that aren't in the server yet, and the run that adds them. */}
      <StageInvites flow={invites} />

      {/* Phones: one compact bill row per stage. */}
      <CompactFleet
        instances={instances}
        now={now}
        control={control}
        guildName={fleet.guild.name}
        guildId={fleet.guild.id}
        myChannel={me?.voiceChannelId ?? null}
        onInvite={onInvite}
      />

      {/* The bill */}
      <div
        ref={scroller}
        onWheel={() => (lastUserScroll.current = Date.now())}
        onTouchMove={() => (lastUserScroll.current = Date.now())}
        className="relative min-h-0 flex-1 overflow-auto border-t-2 border-ink max-md:hidden"
      >
        <div
          className="grid min-w-full"
          style={{
            gridTemplateColumns: `3.5rem repeat(${configured + (showMore ? 1 : 0)}, minmax(min(82vw, 15rem), 1fr))`,
          }}
        >
          {/* Sticky header row */}
          <div className="sticky left-0 top-0 z-30 border-b border-ink bg-stock" />
          {instances.map((i) => (
            <StageHeader key={i.instance} inst={i} guildId={fleet.guild.id} />
          ))}
          {showMore ? <MoreHeader /> : null}

          {/* Time axis */}
          <div className="sticky left-0 z-20 border-r border-rule bg-stock" style={{ height }}>
            {ticks.map((t) => {
              const major = new Date(t).getMinutes() % 10 === 0;
              const y = px(t - origin);
              // Leave the NOW tag clear: no label within its height, none for the current minute.
              if (y < 10 || Math.abs(y - nowY) < 24 || fmt.clock(t) === fmt.clock(now)) return null;
              return (
                <span
                  key={t}
                  className={cx("clock absolute right-2 -translate-y-1/2 text-[12px]", major ? "text-ink" : "text-ink-3")}
                  style={{ top: y }}
                >
                  {fmt.clock(t)}
                </span>
              );
            })}
          </div>

          {instances.map((i) => (
            <StageColumn
              key={i.instance}
              inst={i}
              origin={origin}
              now={now}
              scale={scale}
              height={height}
              control={control}
              guildName={fleet.guild.name}
              mine={Boolean(me?.voiceChannelId && i.playback?.voiceChannelId === me.voiceChannelId)}
              onInvite={onInvite(i.instance)}
            />
          ))}
          {showMore ? <MoreColumn height={height} /> : null}
        </div>

        {/* Hour rules and the NOW line span every stage */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 z-0" style={{ top: HEADER_H, height }}>
          {ticks.map((t) => (
            <div
              key={t}
              className={cx("absolute left-14 right-0 border-t", new Date(t).getMinutes() % 10 === 0 ? "border-rule" : "border-rule-soft")}
              style={{ top: px(t - origin) }}
            />
          ))}
        </div>
        <div
          aria-hidden
          data-tour="fleet.now"
          className="pointer-events-none absolute left-14 right-0 z-[2] h-[2px] -translate-y-1/2 bg-now"
          style={{ top: HEADER_H, transform: `translateY(${nowY}px)`, transition: "transform 1s linear" }}
        />
        <div
          className="pointer-events-none absolute left-0 right-0 z-[26]"
          style={{ top: HEADER_H, transform: `translateY(${nowY}px)`, transition: "transform 1s linear" }}
        >
          <span className="clock sticky left-0 inline-block -translate-y-1/2 rounded-[3px] bg-now px-1.5 py-0.5 text-[15px] text-white shadow-[0_2px_6px_rgb(212_0_31/0.35)]">
            {fmt.clock(now)}
          </span>
        </div>
      </div>

      <Strip guildId={fleet.guild.id} />
    </div>
  );
}

const HEADER_H = 104;

function StageHeader({ inst, guildId }: { inst: FleetInstance; guildId: string }) {
  const t = useTranslations("dash.fleet.status");
  const s = stage(inst.instance);
  const nav = useTransitionNav();
  const p = inst.playback;
  const status = !inst.inGuild
    ? t("notInServer")
    : !inst.online
      ? t("offAir")
      : p?.isConnected
        ? t("listening", { channel: p.voiceChannelName ?? t("voice"), count: p.listeners ?? 0 })
        : t("bench");
  return (
    // Every header carries the tour target; the tour points at the first.
    <div data-tour="fleet.stages" className="sticky top-0 z-20 border-b border-ink bg-stock px-3 pb-2" style={{ height: HEADER_H }}>
      <div
        className={cx("mb-3 h-2", !inst.inGuild && "bg-[length:14px_8px]")}
        style={
          inst.inGuild
            ? { background: s.color }
            : { backgroundImage: `linear-gradient(to right, ${"#8a8378"} 60%, transparent 0)`, backgroundSize: "14px 8px" }
        }
      />
      <button
        type="button"
        onClick={() => nav(`/servers/${guildId}/player?bot=${inst.instance}`)}
        disabled={!inst.inGuild}
        className={cx("group flex max-w-full items-start gap-1 text-left", !inst.inGuild && "cursor-default")}
        style={{ viewTransitionName: `stage-${inst.instance}` } as React.CSSProperties}
      >
        <span className={cx("bill truncate text-[38px]", !inst.inGuild && "text-ink-3")}>{inst.name}</span>
        {inst.inGuild ? <ArrowUpRight size={18} className="mt-1 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" /> : null}
      </button>
      <p className="mt-1 flex items-center gap-1.5 truncate text-[13px] font-semibold text-ink-2">
        {p?.isConnected ? <Volume2 size={14} className="shrink-0" style={{ color: s.color }} /> : null}
        <span className="truncate">{status}</span>
      </p>
    </div>
  );
}

function MoreHeader() {
  const t = useTranslations("dash.fleet.more");
  return (
    <div className="sticky top-0 z-20 border-b border-ink bg-stock px-3 pb-2" style={{ height: HEADER_H }}>
      <div className="mb-3 h-2" style={{ backgroundImage: "linear-gradient(to right, #b9b1a4 60%, transparent 0)", backgroundSize: "14px 8px" }} />
      <p className="bill text-[38px] text-ink-3">{t("title")}</p>
      <p className="mt-1 text-[13px] font-semibold text-ink-3">{t("coming")}</p>
    </div>
  );
}

/** Which "Couldn't …" toast a failed command shows (keys under dash.fleet.fail). */
type FailKey = "move" | "previous" | "resume" | "pause" | "skip" | "skipto" | "remove";

type Control = (inst: number, cmd: Parameters<ReturnType<typeof useGuildLive>["send"]>[1], params?: Record<string, unknown>, fail?: FailKey) => Promise<unknown>;

/** A plain click on an invite link starts the guided run instead; modified clicks (new tab) keep the link. */
function inviteClick(onInvite?: () => void) {
  if (!onInvite) return undefined;
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onInvite();
  };
}

function StageColumn({
  inst,
  origin,
  now,
  scale,
  height,
  control,
  guildName,
  mine,
  onInvite,
}: {
  inst: FleetInstance;
  origin: number;
  now: number;
  scale: number;
  height: number;
  control: Control;
  guildName: string;
  mine: boolean;
  /** Start the guided invite for this stage (managers); without it the link just opens Discord. */
  onInvite?: () => void;
}) {
  const t = useTranslations("dash.fleet");
  const fmt = useDashFormat();
  const s = stage(inst.instance);
  const p = inst.playback;
  const px = (ms: number) => toPx(ms, scale);
  const nowY = px(now - origin);

  // Remember the set that just finished so it can leave the bill.
  const prev = useRef<{ key: string; top: number; height: number; title: string } | null>(null);
  const [ghost, setGhost] = useState<{ key: string; top: number; height: number; title: string } | null>(null);
  const curKey = p?.currentTrack ? `${p.currentTrack.url}|${p.currentTrack.title}` : "";
  useEffect(() => {
    const before = prev.current;
    if (before && before.key !== curKey) {
      setGhost(before);
      const id = setTimeout(() => setGhost(null), 650);
      return () => clearTimeout(id);
    }
  }, [curKey]);

  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);

  if (!inst.inGuild) {
    return (
      <div className="relative border-r border-rule px-3" style={{ height }}>
        <div className="absolute inset-x-3 inset-y-0 rounded-[2px] border-[1.5px] border-dashed border-ink/35" />
        <div className="sticky z-10 mx-1.5 mt-6 rounded-[4px] border-[1.5px] border-dashed border-ink/50 bg-stock p-4" style={{ top: HEADER_H + 24 }}>
          <p className="bill text-[30px]">{t("missing.title", { guild: guildName })}</p>
          <p className="mt-2 text-[14px] leading-snug text-ink-2">
            {t.rich("missing.body", { name: inst.name, code: (chunks) => <code className="font-semibold">{chunks}</code> })}
          </p>
          <a
            href={inst.inviteUrl}
            target="_blank"
            rel="noreferrer"
            onClick={inviteClick(onInvite)}
            className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-ink px-3.5 text-[13px] font-semibold text-stock hover:bg-ink-2"
          >
            {t("missing.invite", { name: inst.name })} <ArrowUpRight size={14} />
          </a>
        </div>
      </div>
    );
  }

  if (!inst.online) {
    return (
      <div className="hatch relative border-r border-rule" style={{ height }}>
        <div className="sticky z-10 mx-3 mt-6 rounded-[4px] border border-ink/30 bg-stock p-4" style={{ top: HEADER_H + 24 }}>
          <p className="bill text-[30px] text-ink-2">{t("offline.title")}</p>
          <p className="mt-2 text-[14px] text-ink-2">{t("offline.body", { name: inst.name })}</p>
        </div>
      </div>
    );
  }

  if (!p?.currentTrack) {
    return (
      <div className="relative border-r border-rule" style={{ height, background: `color-mix(in srgb, ${s.tint} 45%, transparent)` }}>
        <div
          className="absolute left-3 right-3 z-[3] mx-auto max-w-[26rem] rounded-[4px] border-2 bg-stock/90 p-4"
          style={{ top: Math.max(12, nowY + 16), borderColor: s.color }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={s.benchArt} alt="" width={480} height={320} className="-mt-1 mb-1 w-full" />
          <p className="bill text-[30px]">{t("bench.title")}</p>
          <p className="mt-1.5 text-[14px] leading-snug text-ink-2">
            {p?.isConnected ? t("bench.waiting", { channel: p.voiceChannelName ?? "" }) : t("bench.idle")}
            {inst.binding.voiceChannelId ? ` ${t("bench.homeSet")}` : ` ${t("bench.sendIt")}`}
          </p>
          <Button className="mt-3" size="sm" variant="stage" stageColor={s.color} stageOn={s.on} onClick={() => openAdd(inst.instance)}>
            <Play size={14} /> {t("bench.start")}
          </Button>
        </div>
      </div>
    );
  }

  const start = currentStart(p, now);
  const curDur = trackMs(p.currentTrack);
  const curTop = px(start - origin);
  const curH = Math.max(px(curDur), CUR_MIN_PX);
  // Later sets shift down by whatever the on-stage block was stretched; their printed start times stay exact.
  const stretch = curH - px(curDur);
  const playedH = Math.min(curH, Math.max(0, nowY - curTop));
  prev.current = { key: curKey, top: curTop, height: curH, title: p.currentTrack.title };

  let cursor = start + curDur;
  const upcoming = p.queue.map((t, idx) => {
    const top = px(cursor - origin) + stretch;
    const h = px(trackMs(t));
    const at = cursor;
    cursor += trackMs(t);
    return { t, idx, top, h, at };
  });
  const endTop = px(cursor - origin) + stretch;
  const paused = p.isPaused;
  const remaining = Math.max(0, curDur - livePosition(p, now));

  return (
    <div className="relative border-r border-rule" style={{ height }}>
      {ghost ? (
        <div
          aria-hidden
          className="absolute inset-x-1.5 z-[3] rounded-[3px] p-3"
          style={{ top: ghost.top, height: ghost.height, background: s.color, color: s.on, animation: "set-off 600ms cubic-bezier(0.7,0,0.84,0) forwards" }}
        >
          <p className="bill truncate text-[22px]">{ghost.title}</p>
        </div>
      ) : null}

      {/* Now playing set */}
      <article
        key={curKey}
        data-tour="fleet.set"
        aria-label={t("nowOn", { stage: inst.name, title: p.currentTrack.title, author: p.currentTrack.author })}
        className="print-pull absolute inset-x-1.5 z-[3] overflow-hidden rounded-[3px]"
        style={{ top: curTop, height: curH, background: s.color, color: s.on }}
      >
        <div aria-hidden className="hatch absolute inset-x-0 top-0 bg-ink/15" style={{ height: playedH }} />
        <div className="relative flex h-full flex-col p-3">
          <div className="flex items-start gap-2">
            <p className="bill line-clamp-2 min-w-0 flex-1 text-[24px]">{p.currentTrack.title}</p>
            <span className="clock shrink-0 text-[26px] leading-none" aria-label={t("timeLeft", { time: fmtMs(remaining) })}>
              {paused ? "II" : `−${fmtMs(remaining)}`}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[13px] font-semibold opacity-90">
            {p.currentTrack.author} · {p.currentTrack.duration}
            {mine ? ` · ${t("yourChannel")}` : ""}
          </p>
          <div className="mt-auto flex items-center gap-1 pt-2" style={{ position: "sticky", bottom: 8 }}>
            <Transport inst={inst.instance} paused={paused} color={s.on} control={control} />
          </div>
        </div>
      </article>

      {/* Upcoming sets */}
      {upcoming.map(({ t, idx, top, h, at }) => (
        <UpcomingBlock
          key={`${t.url}|${t.title}|${idx}`}
          track={t}
          position={idx + 1}
          top={top}
          height={h}
          at={at}
          inst={inst.instance}
          control={control}
          dragging={drag?.from === idx + 1}
          dropBefore={drag?.over === idx + 1 && drag.from !== idx + 1}
          onDragStart={() => setDrag({ from: idx + 1, over: null })}
          onDragOver={() => setDrag((d) => (d ? { ...d, over: idx + 1 } : d))}
          onDrop={() => {
            if (drag && drag.from !== idx + 1) void control(inst.instance, "move", { from: drag.from, to: idx + 1 }, "move");
            setDrag(null);
          }}
          onDragEnd={() => setDrag(null)}
        />
      ))}

      {/* Queue end */}
      <div
        className="absolute inset-x-1.5 z-[3] rounded-[3px] border-[1.5px] border-dashed bg-stock/80 p-3"
        style={{ top: endTop + 4, height: QUEUE_END_PX, borderColor: s.color }}
      >
        <div className="flex items-center gap-2">
          <p className="clock text-[34px] leading-none" style={{ color: s.color === "#f5b700" ? "#9a7300" : s.color }}>
            {fmt.clock(cursor)}
          </p>
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => openAdd(inst.instance)}>
            <Plus size={14} /> {t("queueEnd.addSongs")}
          </Button>
        </div>
        <p className="mt-1.5 text-[13px] leading-snug text-ink-2">
          {t("queueEnd.ends")} {p.autoplay ? t("queueEnd.autoplayOn") : t("queueEnd.autoplayOff")}
        </p>
      </div>
    </div>
  );
}

function Transport({ inst, paused, color, control }: { inst: number; paused: boolean; color: string; control: Control }) {
  const t = useTranslations("dash.fleet.transport");
  const cls = "hover:bg-black/15 focus-visible:outline-current";
  return (
    <>
      <IconButton label={t("previous")} size={32} className={cls} style={{ color }} onClick={() => void control(inst, "previous", {}, "previous")}>
        <SkipBack size={16} fill="currentColor" />
      </IconButton>
      <IconButton
        label={paused ? t("resume") : t("pause")}
        size={32}
        className="bg-black/20 hover:bg-black/30"
        style={{ color }}
        onClick={() => void control(inst, paused ? "resume" : "pause", {}, paused ? "resume" : "pause")}
      >
        {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
      </IconButton>
      <IconButton label={t("skip")} size={32} className={cls} style={{ color }} onClick={() => void control(inst, "skip", {}, "skip")}>
        <SkipForward size={16} fill="currentColor" />
      </IconButton>
    </>
  );
}

function UpcomingBlock({
  track,
  position,
  top,
  height,
  at,
  inst,
  control,
  dragging,
  dropBefore,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  track: Track;
  position: number;
  top: number;
  height: number;
  at: number;
  inst: number;
  control: Control;
  dragging: boolean;
  dropBefore: boolean;
  onDragStart: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  const t = useTranslations("dash.fleet.upcoming");
  const fmt = useDashFormat();
  const s = stage(inst);
  const tall = height >= 50;
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      onDragEnd={onDragEnd}
      className={cx(
        "print-pull group absolute inset-x-1.5 z-[3] cursor-grab overflow-hidden rounded-[3px] transition-[opacity,transform] duration-200 active:cursor-grabbing",
        dragging && "scale-[0.98] opacity-40",
      )}
      style={{ top: top + 2, height: Math.max(height - 2, 22), background: s.color, color: s.on }}
    >
      {dropBefore ? <span aria-hidden className="absolute inset-x-0 top-0 z-10 h-[3px] bg-ink" /> : null}
      <div className={cx("flex h-full px-3", tall ? "flex-col gap-0.5 py-1.5" : "items-center gap-2")}>
        <div className="flex min-w-0 items-start gap-2">
          <p className={cx("bill min-w-0 flex-1 truncate", tall ? "text-[20px]" : "text-[15px]")}>{track.title}</p>
          <span className="clock shrink-0 text-[12px] opacity-85">{fmt.clock(at)}</span>
          <Menu
            label={t("actions", { title: track.title })}
            align="right"
            trigger={({ open, toggle, id }) => (
              <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-controls={id}
                aria-label={t("actions", { title: track.title })}
                className="-mr-1 -mt-0.5 rounded-[3px] p-0.5 opacity-70 transition-opacity hover:bg-black/15 hover:opacity-100 focus-visible:opacity-100"
              >
                <MoreHorizontal size={16} />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuItem onSelect={() => { close(); void control(inst, "skipto", { position }, "skipto"); }}>
                  <Play size={15} /> {t("playNow")}
                </MenuItem>
                <MenuItem disabled={position === 1} onSelect={() => { close(); void control(inst, "move", { from: position, to: 1 }, "move"); }}>
                  <ListPlus size={15} /> {t("playNext")}
                </MenuItem>
                <MenuItem danger onSelect={() => { close(); void control(inst, "remove", { position }, "remove"); }}>
                  <Trash2 size={15} /> {t("remove")}
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
        {tall ? (
          <p className="truncate text-[12.5px] font-semibold opacity-90">
            {track.author} · {track.duration}
            {track.requestedBy ? ` · ${track.requestedBy.username}` : ""}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function MoreColumn({ height }: { height: number }) {
  const t = useTranslations("dash.fleet.more");
  return (
    <div className="relative px-3" style={{ height }}>
      <div className="sticky z-10 mt-6 rounded-[4px] border-[1.5px] border-dashed border-ink/35 bg-stock p-4" style={{ top: HEADER_H + 24 }}>
        <p className="bill text-[28px] text-ink-2">{t("freeTitle")}</p>
        <p className="mt-2 text-[14px] leading-snug text-ink-2">{t("body")}</p>
      </div>
    </div>
  );
}

function Strip({ guildId }: { guildId: string }) {
  const { data } = useActivity(30);
  const t = useTranslations("dash.fleet.strip");
  const fmt = useDashFormat();
  const ref = useRef<HTMLDivElement>(null);
  // Pinned to the bottom of the bill: keep the assistant bubble off the "Last 30 days" link.
  useAssistantLift(true, ref);
  return (
    <div ref={ref} className="relative z-30 flex items-center gap-4 border-t-2 border-ink bg-ink px-4 py-2.5 text-stock max-md:sticky max-md:bottom-0 sm:gap-6 sm:px-6">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/dash/crowd-strip.webp"
        alt=""
        width={768}
        height={256}
        className="pointer-events-none absolute bottom-full right-6 hidden h-16 w-auto opacity-90 md:block"
      />
      {data ? (
        <dl className="flex min-w-0 items-baseline gap-x-4 sm:gap-x-6">
          <Stat value={fmt.count(data.totals.plays)} label={t("plays", { count: data.totals.plays })} />
          <Stat value={fmt.listening(data.totals.listeningMs)} label={t("listened")} />
          <span className="max-sm:hidden">
            <Stat value={fmt.count(data.totals.requesters)} label={t("requesters", { count: data.totals.requesters })} />
          </span>
        </dl>
      ) : (
        <span className="text-sm text-stock/60">{t("loading")}</span>
      )}
      <Link
        href={`/servers/${guildId}/activity`}
        aria-label={t("activityLabel")}
        className="ml-auto flex shrink-0 items-center gap-1 text-sm font-semibold text-stock/80 hover:text-stock"
      >
        <span className="max-sm:hidden">{t("last30")}</span> <ArrowUpRight size={14} />
      </Link>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="sr-only">{label}</dt>
      <dd className="clock text-[26px] leading-none">{value}</dd>
      <span aria-hidden className="text-[13px] text-stock/70">
        {label}
      </span>
    </div>
  );
}

// ── Phones ──────────────────────────────────────────────────────────────────

function CompactFleet({
  instances,
  now,
  control,
  guildName,
  guildId,
  myChannel,
  onInvite,
}: {
  instances: FleetInstance[];
  now: number;
  control: Control;
  guildName: string;
  guildId: string;
  myChannel: string | null;
  onInvite: (instance: number) => (() => void) | undefined;
}) {
  return (
    <div className="space-y-4 border-t-2 border-ink px-4 pb-6 pt-4 md:hidden">
      {instances.map((i) => (
        <CompactStage
          key={i.instance}
          inst={i}
          now={now}
          control={control}
          guildName={guildName}
          guildId={guildId}
          mine={Boolean(myChannel && i.playback?.voiceChannelId === myChannel)}
          onInvite={onInvite(i.instance)}
        />
      ))}
    </div>
  );
}

function CompactStage({
  inst,
  now,
  control,
  guildName,
  guildId,
  mine,
  onInvite,
}: {
  inst: FleetInstance;
  now: number;
  control: Control;
  guildName: string;
  guildId: string;
  mine: boolean;
  onInvite?: () => void;
}) {
  const t = useTranslations("dash.fleet");
  const fmt = useDashFormat();
  const s = stage(inst.instance);
  const p = inst.playback;
  const nav = useTransitionNav();
  const status = !inst.inGuild
    ? t("status.notInServer")
    : !inst.online
      ? t("status.offAir")
      : p?.isConnected
        ? t(mine ? "status.listeningMine" : "status.listening", { channel: p.voiceChannelName ?? t("status.voice"), count: p.listeners ?? 0 })
        : t("status.bench");

  let body: React.ReactNode;
  if (!inst.inGuild) {
    body = (
      // The tour's "add another bot" step points at the missing-stages banner; with no banner a phone falls back to
      // this card (wide screens hide it, so the step is skipped there).
      <div data-tour="fleet.invite" className="rounded-[4px] border-[1.5px] border-dashed border-ink/45 p-3">
        <p className="text-[14px] leading-snug text-ink-2">{t("missing.compactBody", { name: inst.name, guild: guildName })}</p>
        <a
          href={inst.inviteUrl}
          target="_blank"
          rel="noreferrer"
          onClick={inviteClick(onInvite)}
          className="mt-2.5 inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-ink px-3.5 text-[13px] font-semibold text-stock"
        >
          {t("missing.invite", { name: inst.name })} <ArrowUpRight size={14} />
        </a>
      </div>
    );
  } else if (!inst.online) {
    body = (
      <p className="hatch rounded-[4px] border border-ink/25 p-3 text-[14px] text-ink-2">
        {t("offline.compactBody", { name: inst.name })}
      </p>
    );
  } else if (!p?.currentTrack) {
    body = (
      <div className="flex items-center gap-3 rounded-[4px] p-2" style={{ background: `color-mix(in srgb, ${s.tint} 55%, transparent)` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={s.benchArt} alt="" width={240} height={160} className="w-28 shrink-0" />
        <div className="min-w-0">
          <p className="text-[14px] leading-snug text-ink-2">
            {p?.isConnected ? t("bench.waiting", { channel: p.voiceChannelName ?? "" }) : t("bench.idle")}
          </p>
          <Button className="mt-2" size="sm" variant="stage" stageColor={s.color} stageOn={s.on} onClick={() => openAdd(inst.instance)}>
            <Play size={14} /> {t("bench.startShort")}
          </Button>
        </div>
      </div>
    );
  } else {
    const dur = trackMs(p.currentTrack);
    const pos = livePosition(p, now);
    const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
    let end = now - pos + dur;
    for (const q of p.queue) end += trackMs(q);
    const next = p.queue[0];
    body = (
      <>
        <article
          key={`${p.currentTrack.url}|${p.currentTrack.title}`}
          className="print-pull overflow-hidden rounded-[4px] p-3"
          style={{ background: s.color, color: s.on }}
          aria-label={t("nowOn", { stage: inst.name, title: p.currentTrack.title, author: p.currentTrack.author })}
        >
          <div className="flex items-start gap-2">
            <p className="bill line-clamp-2 min-w-0 flex-1 text-[26px]">{p.currentTrack.title}</p>
            <span className="clock shrink-0 text-[24px] leading-none">
              {p.isPaused ? "II" : `−${fmtMs(Math.max(0, dur - pos))}`}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[13px] font-semibold opacity-90">
            {p.currentTrack.author} · {p.currentTrack.duration}
          </p>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-black/20" aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: s.on, transition: "width 1s linear" }} />
          </div>
          <div className="mt-2 flex items-center gap-1">
            <Transport inst={inst.instance} paused={p.isPaused} color={s.on} control={control} />
          </div>
        </article>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[13px] text-ink-2">
          {next ? (
            <span className="min-w-0 truncate">
              {t.rich("compact.next", { title: next.title, b: (chunks) => <span className="font-semibold text-ink">{chunks}</span> })}
            </span>
          ) : null}
          <span className="ml-auto shrink-0">
            {t.rich("compact.queued", {
              count: p.queue.length,
              time: fmt.clock(end),
              clock: (chunks) => <span className="clock text-[15px] text-ink">{chunks}</span>,
            })}
          </span>
        </p>
      </>
    );
  }

  return (
    // Every row carries the tour target; the tour points at the first.
    <section aria-label={inst.name} data-tour="fleet.rows">
      <div
        className="h-1.5"
        style={
          inst.inGuild
            ? { background: s.color }
            : { backgroundImage: "linear-gradient(to right, #8a8378 60%, transparent 0)", backgroundSize: "14px 6px" }
        }
      />
      <div className="flex items-baseline gap-2 pb-2 pt-1.5">
        <button
          type="button"
          disabled={!inst.inGuild}
          onClick={() => nav(`/servers/${guildId}/player?bot=${inst.instance}`)}
          className={cx("bill shrink-0 text-[30px]", !inst.inGuild && "text-ink-3")}
        >
          {inst.name}
        </button>
        <span className="min-w-0 truncate text-[13px] font-semibold text-ink-2">{status}</span>
      </div>
      {body}
    </section>
  );
}
