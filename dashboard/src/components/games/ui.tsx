"use client";

import { cx, Slider } from "@/components/fest/ui";
import type { RoomView, SongCard } from "@/lib/activity/types";
import { Check, Crown, Volume2, VolumeX, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { avatarPath } from "./client";
import type { RoundAudio } from "./useRoundAudio";

/**
 * Small pieces of the games Activity, in the festival-bill vocabulary
 * (DESIGN.md): printed stock, ink, hairline rules, 4px corners. Stage colours
 * stay with bot instances; right answers print in signal green, wrong ones
 * and the running clock in NOW red.
 */

export type ViewPlayer = RoomView["players"][number];

export function Avatar({ player, size = 28 }: { player: Pick<ViewPlayer, "id" | "name" | "avatar">; size?: number }) {
  const src = avatarPath(player.id, player.avatar);
  const initial = [...player.name.trim()][0]?.toUpperCase() ?? "?";
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- relayed avatar, already 64 px
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full border border-ink/20 bg-stock-deep" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full border border-ink/20 bg-stock-deep font-semibold text-ink-2"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
    >
      {initial}
    </span>
  );
}

/** A player's line: avatar, name, host crown, "you", away. */
export function PlayerTag({ player, isHost, isYou, children }: { player: ViewPlayer; isHost: boolean; isYou: boolean; children?: ReactNode }) {
  const t = useTranslations("games.lobby");
  return (
    <li className={cx("flex min-w-0 items-center gap-2 py-1.5", !player.active && "opacity-55")}>
      <Avatar player={player} />
      <span className="min-w-0 truncate text-sm font-semibold">{player.name}</span>
      {isHost ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-ink-2">
          <Crown size={13} aria-hidden /> {t("host")}
        </span>
      ) : null}
      {isYou ? <span className="shrink-0 text-[12px] text-ink-3">· {t("you")}</span> : null}
      {!player.active ? <span className="shrink-0 text-[12px] text-ink-3">· {t("away")}</span> : null}
      {children ? <span className="ms-auto shrink-0">{children}</span> : null}
    </li>
  );
}

/** A song cover relayed by our API, or a printed placeholder. */
export function Cover({ song, size = "md", className }: { song: Pick<SongCard, "cover" | "title">; size?: "sm" | "md" | "lg"; className?: string }) {
  const sizes = { sm: "size-12", md: "size-20 sm:size-24", lg: "size-32 sm:size-40" };
  return song.cover ? (
    // eslint-disable-next-line @next/next/no-img-element -- relayed through /api/activity/media
    <img src={song.cover} alt="" className={cx("shrink-0 rounded-[3px] border border-ink object-cover", sizes[size], className)} />
  ) : (
    <span aria-hidden className={cx("hatch shrink-0 rounded-[3px] border border-ink", sizes[size], className)} />
  );
}

/** The round's clock: a bar that empties, NOW red in its last five seconds. */
export function ClockBar({ endsAt, startedAt, now, label }: { endsAt: number; startedAt: number; now: number; label: string }) {
  const total = Math.max(1, endsAt - startedAt);
  const left = Math.max(0, endsAt - now);
  const hurry = left <= 5000;
  return (
    <div className="flex items-center gap-3" role="timer" aria-label={label}>
      <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/10">
        <div
          className={cx("h-full origin-left rounded-full transition-[transform] duration-200 ease-linear", hurry ? "bg-now" : "bg-ink")}
          style={{ transform: `scaleX(${left / total})` }}
        />
      </div>
      <span className={cx("clock w-8 text-end text-xl tabular-nums", hurry && "text-now")} aria-hidden>
        {Math.ceil(left / 1000)}
      </span>
    </div>
  );
}

export type ChoiceState = "idle" | "picked" | "right" | "wrong" | "faded";

/** One answer button; `index` is its key (1–4). */
export function ChoiceButton({
  index,
  state,
  disabled,
  onPick,
  children,
}: {
  index: number;
  state: ChoiceState;
  disabled: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("games.round");
  const styles: Record<ChoiceState, string> = {
    idle: "border-ink bg-paper hover:bg-ink hover:text-stock",
    picked: "border-ink bg-ink text-stock",
    right: "border-signal bg-signal text-white",
    wrong: "border-now bg-paper text-now line-through decoration-2",
    faded: "border-rule bg-paper text-ink-3",
  };
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      aria-pressed={state === "picked" || undefined}
      className={cx(
        "group flex min-h-14 w-full min-w-0 items-center gap-3 rounded-[4px] border-[1.5px] px-3 py-2.5 text-start text-[15px] font-semibold",
        "transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.98] disabled:active:scale-100",
        "disabled:cursor-default",
        styles[state],
      )}
    >
      <span aria-hidden className="clock grid size-7 shrink-0 place-items-center rounded-[3px] border border-current text-base">
        {index + 1}
      </span>
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {state === "right" ? <Check size={18} aria-label={t("right")} className="shrink-0" /> : null}
      {state === "wrong" ? <X size={18} aria-label={t("wrong")} className="shrink-0" /> : null}
    </button>
  );
}

/** How a choice prints: before the reveal only the player's own pick shows. */
export function choiceState(index: number, mine: number | null, correct: number | null): ChoiceState {
  if (correct === null) return mine === index ? "picked" : "idle";
  if (index === correct) return "right";
  if (index === mine) return "wrong";
  return "faded";
}

export function SoundControl({ audio }: { audio: RoundAudio }) {
  const t = useTranslations("games.round");
  const silent = audio.muted || audio.volume === 0;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={audio.toggleMute}
        aria-label={silent ? t("unmute") : t("mute")}
        className="grid size-8 place-items-center rounded-[4px] text-ink hover:bg-ink/[0.06]"
      >
        {silent ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
      </button>
      <Slider
        value={audio.muted ? 0 : audio.volume}
        min={0}
        max={1}
        step={0.05}
        onChange={audio.setVolume}
        label={t("volume")}
        className="hidden w-24 sm:block"
      />
    </div>
  );
}

/** A ruled panel on the bill. */
export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx("rounded-[4px] border border-ink bg-paper/70 p-4 sm:p-5", className)}>{children}</section>;
}
