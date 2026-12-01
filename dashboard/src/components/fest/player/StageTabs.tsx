"use client";

/** One tab per bot in the server: its stage colour, name, and where it is playing. */
import { useRef } from "react";
import { Headphones, Volume2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { stage } from "@/lib/dash/stages";
import type { FleetInstance, Me } from "@/lib/dash/types";
import { cx } from "../ui";

export const PANEL_ID = "stage-panel";
export const tabId = (n: number) => `stage-tab-${n}`;

type WhereKey = "notInServer" | "offAir" | "voice" | "idle";

/** Where the bot is: its voice channel's name, else a `player.status.*` key. */
function where(i: FleetInstance): { channel: string } | { key: WhereKey } {
  if (!i.inGuild) return { key: "notInServer" };
  if (!i.online) return { key: "offAir" };
  if (i.playback?.isConnected) return i.playback.voiceChannelName ? { channel: i.playback.voiceChannelName } : { key: "voice" };
  return { key: "idle" };
}

export function StageTabs({
  instances,
  selected,
  onSelect,
  me,
  className,
}: {
  instances: FleetInstance[];
  selected: number;
  onSelect: (n: number) => void;
  me: Me | null;
  className?: string;
}) {
  const t = useTranslations("player");
  const refs = useRef(new Map<number, HTMLButtonElement>());

  const onKeyDown = (e: React.KeyboardEvent) => {
    const idx = instances.findIndex((i) => i.instance === selected);
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % instances.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + instances.length) % instances.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = instances.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const n = instances[next].instance;
    onSelect(n);
    refs.current.get(n)?.focus();
  };

  return (
    // Phones: a two-column grid (an odd last stage takes the full row);
    // wider: a row that wraps. Every stage stays visible, nothing scrolls.
    <div
      role="tablist"
      aria-label={t("tabs.label")}
      data-tour="player.tabs"
      onKeyDown={onKeyDown}
      className={cx(
        "relative -mx-4 grid grid-cols-2 gap-2 px-4 py-1 sm:-mx-6 sm:flex sm:flex-wrap sm:px-6",
        "[&>*:last-child:nth-child(odd)]:col-span-2",
        className,
      )}
    >
      {instances.map((i) => {
        const s = stage(i.instance);
        const active = i.instance === selected;
        const live = Boolean(i.playback?.isConnected);
        const yours = Boolean(live && me?.voiceChannelId && i.playback?.voiceChannelId === me.voiceChannelId);
        const w = where(i);
        return (
          <button
            key={i.instance}
            ref={(el) => {
              if (el) refs.current.set(i.instance, el);
              else refs.current.delete(i.instance);
            }}
            type="button"
            role="tab"
            id={tabId(i.instance)}
            aria-selected={active}
            aria-controls={PANEL_ID}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(i.instance)}
            className={cx(
              "flex min-w-0 items-center gap-2.5 rounded-[4px] border px-3 py-2 text-left transition-colors duration-150 sm:min-w-[9.75rem] sm:shrink-0",
              active ? "border-ink bg-paper" : "border-rule hover:border-ink/60 hover:bg-paper/50",
            )}
          >
            <span
              aria-hidden
              className="h-3.5 w-3.5 shrink-0 rounded-[2px]"
              style={i.inGuild ? { background: s.color } : { border: "1.5px dashed #8a8378" }}
            />
            <span className="min-w-0">
              <span className={cx("bill block truncate text-[21px] leading-none", !i.inGuild && "text-ink-3")}>{i.name}</span>
              <span className={cx("mt-1 flex items-center gap-1 text-[12.5px] font-semibold", active ? "text-ink-2" : "text-ink-3")}>
                {live ? <Volume2 size={13} className="shrink-0" style={{ color: s.color === "#f5b700" ? "#9a7300" : s.color }} aria-hidden /> : null}
                <span className="max-w-[9rem] truncate">{"channel" in w ? w.channel : t(`status.${w.key}`)}</span>
                {yours ? (
                  <>
                    <Headphones size={13} className="ml-0.5 shrink-0 text-ink" aria-hidden />
                    <span className="sr-only">{t("status.youAreInChannel")}</span>
                  </>
                ) : null}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
