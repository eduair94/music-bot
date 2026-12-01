import type { CSSProperties } from "react";
import { ArrowRight, ArrowUpRight, Pause, Plus, ShieldCheck, User, Volume2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { stage } from "@/lib/dash/stages";
import type { StageLane, StagePresence } from "@/lib/stage-presence";
import { GuildBadge } from "../TopBar";
import { SetupInviteLink } from "./SetupInviteLink";
import { cx } from "./styles";

export interface ServerTile {
  id: string;
  name: string;
  icon: string | null;
  manage: boolean;
  /** Quick setup or saved settings exist (computed on the server); undefined when unknown, which shows no badge. */
  setUp?: boolean;
}

/**
 * A server with Bypass, set as one row of the bill: the server's name, then
 * one lane per Bypass bot in its stage colour (on air with what it plays and
 * where, on the bench, off air, or a dashed lane when it isn't in the
 * server). The whole row opens the server's Fleet: the name's link is
 * stretched over it, so a server you manage that isn't set up can also carry
 * its own "Set up" link to the wizard.
 */
export function ServerRow({ guild, presence, row = 0 }: { guild: ServerTile; presence?: StagePresence; row?: number }) {
  const lanes = presence?.lanes ?? [];
  const cols = Math.max(2, Math.min(lanes.length || 1, 4));
  const needsSetup = guild.manage && guild.setUp === false;
  const t = useTranslations("account.servers.row");
  const num = (chunks: React.ReactNode) => <span className="clock text-[15px] text-ink">{chunks}</span>;
  return (
    <div className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-4 border-t-2 border-ink px-2 py-5 transition-colors duration-150 hover:bg-paper/80 has-[[data-row-link]:focus-visible]:bg-paper/80 sm:px-3 lg:grid-cols-12 lg:gap-x-8">
      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-4 lg:col-span-4">
        <GuildBadge guild={guild} size={56} />
        <span className="min-w-0">
          <Link
            href={`/servers/${guild.id}`}
            data-row-link
            className="bill block truncate text-[34px] leading-[0.9] after:absolute after:inset-0 after:z-[1] after:content-[''] sm:text-[40px]"
          >
            {guild.name}
          </Link>
          <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-semibold text-ink-2">
            <span className="flex items-center gap-1.5">
              {guild.manage ? <ShieldCheck size={14} aria-hidden /> : <User size={14} aria-hidden />}
              {guild.manage ? t("manage") : t("member")}
            </span>
            {presence ? <span>{t.rich("presence", { onAir: presence.onAir, bench: presence.bench, n: num })}</span> : null}
            {needsSetup ? (
              // Above the row's stretched link; dashed because the setup is what's missing.
              <Link
                href={`/servers/${guild.id}/setup`}
                aria-label={t("setUpLabel", { name: guild.name })}
                className="relative z-[2] inline-flex h-6 items-center gap-1 rounded-[3px] border-[1.5px] border-dashed border-ink/60 px-2 text-[12.5px] font-semibold text-ink transition-colors duration-150 hover:border-solid hover:border-ink hover:bg-ink hover:text-stock"
              >
                {t("setUp")} <ArrowRight size={12} aria-hidden />
              </Link>
            ) : null}
          </span>
        </span>
      </span>

      <ArrowRight
        size={22}
        aria-hidden
        className="col-start-2 row-start-1 shrink-0 transition-transform duration-150 ease-out group-hover:translate-x-1 group-has-[[data-row-link]:focus-visible]:translate-x-1 lg:absolute lg:right-3 lg:top-1/2 lg:-mt-[11px]"
      />

      {/* Every row carries the tour target; the tour points at the first. */}
      <span
        data-tour="servers.stages"
        className="col-span-2 row-start-2 grid grid-cols-2 gap-1.5 sm:[grid-template-columns:repeat(var(--lanes),minmax(0,1fr))] lg:col-span-8 lg:col-start-5 lg:row-start-1 lg:pr-11"
        style={{ "--lanes": cols } as CSSProperties}
      >
        {lanes.length ? (
          lanes.map((lane, i) => <Lane key={lane.instance} lane={lane} delay={Math.min(row * 3 + i, 12) * 70} />)
        ) : (
          <UnknownLane />
        )}
      </span>
    </div>
  );
}

function Lane({ lane, delay }: { lane: StageLane; delay: number }) {
  const t = useTranslations("account.servers.lane");
  const s = stage(lane.instance);
  const air = lane.state === "air";
  const where = lane.channel ?? t("voice");
  const label = air
    ? (lane.title ?? t("waiting", { channel: where }))
    : lane.state === "bench"
      ? t("bench")
      : lane.state === "off"
        ? t("off")
        : t("out");

  return (
    <span
      className={cx(
        "flex min-h-[88px] min-w-0 flex-col overflow-hidden rounded-[3px]",
        air && "print-pull",
        lane.state === "off" && "hatch border border-ink/25",
        lane.state === "out" && "border-[1.5px] border-dashed border-ink/40",
      )}
      style={
        air
          ? { background: s.color, color: s.on, animationDelay: `${delay}ms` }
          : lane.state === "bench"
            ? { background: `color-mix(in srgb, ${s.tint} 70%, transparent)` }
            : undefined
      }
      title={
        air && lane.title
          ? t("tooltip", { track: `${lane.title}${lane.author ? ` · ${lane.author}` : ""}`, bot: lane.name, channel: where })
          : undefined
      }
    >
      {/* The stage's colour rule: solid when it's in the server, grey when it's off air, absent when it isn't there. */}
      <span
        aria-hidden
        className="h-1.5 shrink-0"
        style={{ background: air || lane.state === "bench" ? s.color : lane.state === "off" ? "rgb(21 21 21 / 0.3)" : "transparent" }}
      />
      <span className="flex flex-1 flex-col justify-between gap-2 px-3 pb-3 pt-2">
        <span className={cx("bill line-clamp-2 text-[21px] leading-[0.95]", lane.state === "off" && "text-ink-2", lane.state === "out" && "text-ink-3")}>{label}</span>
        <span className={cx("flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold", air ? "opacity-90" : lane.state === "out" ? "text-ink-3" : "text-ink-2")}>
          {air ? lane.paused ? <Pause size={13} aria-label={t("paused")} className="shrink-0" /> : <Volume2 size={13} aria-hidden className="shrink-0" /> : null}
          <span className="truncate">{air ? `${lane.name} · ${where}` : lane.name}</span>
        </span>
      </span>
    </span>
  );
}

/** Bypass is in the server but live state couldn't be read (Redis unavailable). */
function UnknownLane() {
  const t = useTranslations("account.servers.lane");
  return (
    <span className="col-span-full flex min-h-[88px] min-w-0 flex-col overflow-hidden rounded-[3px] border border-rule sm:col-span-1">
      <span aria-hidden className="h-1.5 shrink-0" style={{ background: stage(1).color }} />
      <span className="flex flex-1 flex-col justify-between gap-2 px-3 pb-3 pt-2">
        <span className="bill text-[21px] leading-[0.95]">Bypass</span>
        <span className="text-[12.5px] font-semibold text-ink-2">{t("unavailable")}</span>
      </span>
    </span>
  );
}

/**
 * A server you manage where Bypass is missing: dashed, because it's absent.
 * Discord opens in a new tab; this tab goes to the server's page to wait for
 * Bypass and offer the extra stages.
 */
export function InviteTile({ guild, href }: { guild: ServerTile; href: string }) {
  const t = useTranslations("account.servers.invite");
  return (
    <SetupInviteLink
      guildId={guild.id}
      href={href}
      aria-label={t("tileLabel", { name: guild.name })}
      className="group flex min-w-0 items-center gap-3.5 rounded-[4px] border-[1.5px] border-dashed border-ink/45 px-3 py-3 transition-colors duration-150 hover:border-ink hover:bg-ink hover:text-stock focus-visible:bg-ink focus-visible:text-stock"
    >
      <span className="opacity-80 grayscale transition-[filter,opacity] duration-150 group-hover:opacity-100 group-hover:grayscale-0">
        <GuildBadge guild={guild} size={36} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{guild.name}</span>
      <span className="flex shrink-0 items-center gap-1 text-[13px] font-semibold">
        <Plus size={14} aria-hidden />
        {t("tileAction")}
        <ArrowUpRight size={14} aria-hidden className="opacity-60" />
      </span>
    </SetupInviteLink>
  );
}
