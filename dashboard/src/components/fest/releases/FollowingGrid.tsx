"use client";

import { BellOff, BellRing, ExternalLink, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FollowView } from "@/lib/releases";
import type { ReleaseFilters } from "../../../../../shared/releases";
import { Button, cx, IconButton } from "../ui";
import { Cover, useReleaseFormat } from "./parts";

const FILTERS: (keyof ReleaseFilters)[] = ["albums", "singles", "compilations", "features"];

/** The artists a user (or a server feed) follows: latest release, filter chips, mute, unfollow. */
export function FollowingGrid({
  follows,
  onPatch,
  onUnfollow,
  readOnly,
  showMute = true,
  showFilters = true,
}: {
  follows: FollowView[];
  onPatch?: (artistId: string, patch: { filters?: ReleaseFilters; muted?: boolean }) => Promise<unknown>;
  onUnfollow: (artistId: string) => Promise<unknown>;
  readOnly?: boolean;
  showMute?: boolean;
  showFilters?: boolean;
}) {
  const t = useTranslations("releases.grid");
  const { typeLabel, releaseDate } = useReleaseFormat();
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <ul className="border-b border-rule">
      {follows.map((f) => (
        <li key={f.artistId} className={cx("border-t-2 border-ink py-3", f.muted && "opacity-70")}>
          <div className="flex items-start gap-3">
            <Cover src={f.artistImage} alt={f.artistName} size={52} round />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <a
                  href={`https://open.spotify.com/artist/${f.artistId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="bill truncate text-[26px] leading-[0.95] decoration-2 underline-offset-4 hover:underline"
                >
                  {f.artistName}
                </a>
                {f.muted ? (
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                    <BellOff size={12} aria-hidden /> {t("muted")}
                  </span>
                ) : null}
              </div>
              {f.latest ? (
                <a
                  href={f.latest.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 flex min-w-0 items-center gap-2 text-[14px] text-ink-2 hover:text-ink"
                >
                  <Cover src={f.latest.cover.small ?? f.latest.cover.medium} alt={f.latest.name} size={28} />
                  <span className="min-w-0 truncate">
                    <span className="font-semibold text-ink">{f.latest.name}</span> · {typeLabel(f.latest)} · {releaseDate(f.latest.date)}
                  </span>
                  <ExternalLink size={13} aria-hidden className="shrink-0" />
                </a>
              ) : (
                <p className="mt-1.5 text-[14px] text-ink-3">{t("checking")}</p>
              )}
              {showFilters && !readOnly && onPatch ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={t("filtersLabel", { name: f.artistName })}>
                  {FILTERS.map((key) => {
                    const on = f.filters[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => void onPatch(f.artistId, { filters: { ...f.filters, [key]: !on } })}
                        className={cx(
                          "h-7 rounded-full border px-2.5 text-[12.5px] font-semibold transition-colors",
                          on ? "border-ink bg-ink text-stock" : "border-rule text-ink-2 hover:border-ink hover:text-ink",
                        )}
                      >
                        {t(`filters.${key}`)}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            {!readOnly ? (
              <div className="flex shrink-0 items-center gap-0.5">
                {showMute && onPatch ? (
                  <IconButton
                    label={f.muted ? t("unmute", { name: f.artistName }) : t("mute", { name: f.artistName })}
                    className="hover:bg-ink/[0.07]"
                    aria-pressed={f.muted}
                    onClick={() => void onPatch(f.artistId, { muted: !f.muted })}
                  >
                    {f.muted ? <BellRing size={16} /> : <BellOff size={16} />}
                  </IconButton>
                ) : null}
                <IconButton label={t("unfollowLabel", { name: f.artistName })} className="hover:bg-now hover:text-white" onClick={() => setConfirming(f.artistId)}>
                  <X size={17} />
                </IconButton>
              </div>
            ) : null}
          </div>
          {confirming === f.artistId ? (
            <div className="ml-[64px] mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[4px] border border-now bg-paper px-3.5 py-2.5">
              <p className="min-w-0 flex-1 text-[14px] text-ink">
                {t.rich("confirm", { name: f.artistName, strong: (chunks) => <strong>{chunks}</strong> })}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={async () => {
                    await onUnfollow(f.artistId);
                    setConfirming(null);
                  }}
                >
                  {t("unfollow")}
                </Button>
                <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirming(null)}>
                  {t("keep")}
                </Button>
              </div>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
