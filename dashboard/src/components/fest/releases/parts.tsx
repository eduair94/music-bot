"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReleaseSummary } from "../../../../../shared/releases";
import { cx } from "../ui";

/** Square cover / avatar; falls back to initials on an ink block. */
export function Cover({ src, alt, size = 56, round = false }: { src: string | null | undefined; alt: string; size?: number; round?: boolean }) {
  const initials = alt
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  const shape = round ? "rounded-full" : "rounded-[3px]";
  if (!src) {
    return (
      <span
        aria-hidden
        className={cx("bill grid shrink-0 place-items-center bg-ink text-stock", shape)}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      >
        {initials || "♪"}
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={size} height={size} loading="lazy" className={cx("shrink-0 border border-ink/15 object-cover", shape)} style={{ width: size, height: size }} />;
}

const TYPE = { ALBUM: "types.ALBUM", SINGLE: "types.SINGLE", EP: "types.EP", COMPILATION: "types.COMPILATION" } as const satisfies Record<ReleaseSummary["type"], string>;

/** Release type label ("Album", "Coming soon") and date ("Nov 20", "Out Dec 5") in the page's language. */
export function useReleaseFormat() {
  const t = useTranslations("releases");
  const locale = useLocale();

  const typeLabel = (release: Pick<ReleaseSummary, "type">, kind?: "release" | "feature" | "prerelease"): string => {
    if (kind === "prerelease") return t("types.prerelease");
    if (kind === "feature") return t("types.feature");
    const key = TYPE[release.type];
    return key ? t(key) : t("types.release");
  };

  /** "Nov 20" this year, "Nov 20, 2024" otherwise; future dates read "Out Dec 5". */
  const releaseDate = (iso: string | null): string => {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const sameYear = date.getUTCFullYear() === new Date().getUTCFullYear();
    // The page's locale on both sides, so the server and the browser print the same text (hydration).
    const text = date.toLocaleDateString(locale, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric", timeZone: "UTC" });
    return date.getTime() > Date.now() ? t("outOn", { date: text }) : text;
  };

  return { typeLabel, releaseDate };
}

export const Cmd = ({ children }: { children: React.ReactNode }) => <code className="[font-family:inherit] font-semibold text-ink">{children}</code>;
