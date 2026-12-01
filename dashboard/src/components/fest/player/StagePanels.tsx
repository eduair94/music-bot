"use client";

/** A stage with no set on: on the bench, off air, or not invited yet. */
import { ArrowUpRight, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { stage } from "@/lib/dash/stages";
import type { FleetInstance, Me } from "@/lib/dash/types";
import { Button } from "../ui";
import { lockProps, openAdd, useGateOf } from "./shared";

/** The slash command the copy points at (a command name, never translated). */
const PLAY_COMMAND = "/play";

export function BenchPanel({ inst, me }: { inst: FleetInstance; me: Me | null }) {
  const t = useTranslations("player.bench");
  const s = stage(inst.instance);
  const p = inst.playback;
  const play = useGateOf(me)("play");
  return (
    <section
      aria-labelledby="bench-title"
      className="overflow-hidden rounded-[4px] border-2"
      style={{ borderColor: s.color, background: `color-mix(in srgb, ${s.tint} 55%, transparent)` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={s.benchArt} alt="" width={960} height={640} className="mx-auto block w-full max-w-[36rem] px-6 pt-6" />
      <div className="border-t-2 bg-stock/80 px-5 pb-5 pt-4 sm:px-6" style={{ borderColor: s.color }}>
        <h2 id="bench-title" className="bill text-[40px] sm:text-[48px]">
          {t("title")}
        </h2>
        <p className="mt-2 max-w-[52ch] text-[15px] leading-snug text-ink-2">
          {p?.isConnected
            ? p.voiceChannelName
              ? t("waitingIn", { name: inst.name, channel: p.voiceChannelName })
              : t("waiting", { name: inst.name })
            : t("free", { name: inst.name })}{" "}
          {t("idle", { command: `${PLAY_COMMAND} <song>` })}
        </p>
        <Button
          data-tour="player.add"
          className="mt-4 aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
          variant="stage"
          stageColor={s.color}
          stageOn={s.on}
          {...lockProps(play)}
          onClick={() => play.ok && openAdd(inst.instance)}
        >
          <Plus size={15} aria-hidden /> {t("add")}
        </Button>
        {!play.ok ? <p className="mt-2 text-[13px] text-ink-2">{play.reason}</p> : null}
      </div>
    </section>
  );
}

export function OffAirPanel({ inst }: { inst: FleetInstance }) {
  const t = useTranslations("player.offAir");
  return (
    <section aria-labelledby="offair-title" className="hatch rounded-[4px] border border-ink/30 p-6 sm:p-8">
      <div className="max-w-[44ch] rounded-[4px] bg-stock p-5">
        <h2 id="offair-title" className="bill text-[40px] text-ink-2">
          {t("title")}
        </h2>
        <p className="mt-2 text-[15px] leading-snug text-ink-2">{t("body", { name: inst.name })}</p>
      </div>
    </section>
  );
}

export function InvitePanel({ inst, guildName, me }: { inst: FleetInstance; guildName: string; me: Me | null }) {
  const t = useTranslations("player.invite");
  const s = stage(inst.instance);
  return (
    <section
      aria-labelledby="invite-title"
      className="grid items-center gap-6 rounded-[4px] border-[1.5px] border-dashed border-ink/50 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
    >
      <div>
        <h2 id="invite-title" className="bill text-[40px] sm:text-[48px]">
          {t("title", { guild: guildName })}
        </h2>
        <p className="mt-3 max-w-[52ch] text-[15px] leading-snug text-ink-2">
          {t.rich("body", {
            name: inst.name,
            command: PLAY_COMMAND,
            code: (chunks) => <code className="font-semibold">{chunks}</code>,
          })}
        </p>
        <a
          href={inst.inviteUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-[4px] bg-ink px-4 text-sm font-semibold text-stock transition-colors hover:bg-ink-2"
        >
          {t("button", { name: inst.name })} <ArrowUpRight size={15} />
        </a>
        {me && !me.isAdmin ? <p className="mt-3 text-[13px] text-ink-3">{t("needsManage")}</p> : null}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={s.benchArt} alt="" width={960} height={640} className="w-full opacity-45 grayscale" />
    </section>
  );
}
