"use client";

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

const TYPE: Record<ReleaseSummary["type"], string> = { ALBUM: "Album", SINGLE: "Single", EP: "EP", COMPILATION: "Compilation" };

export function typeLabel(release: Pick<ReleaseSummary, "type">, kind?: "release" | "feature" | "prerelease"): string {
  if (kind === "prerelease") return "Coming soon";
  if (kind === "feature") return "Feature";
  return TYPE[release.type] ?? "Release";
}

/** "Nov 20" this year, "Nov 20, 2024" otherwise; future dates read "Out Dec 5". */
export function releaseDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getUTCFullYear() === new Date().getUTCFullYear();
  // Fixed locale: the server and the browser must print the same text (hydration).
  const text = date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: sameYear ? undefined : "numeric", timeZone: "UTC" });
  return date.getTime() > Date.now() ? `Out ${text}` : text;
}

export const Cmd = ({ children }: { children: React.ReactNode }) => <code className="[font-family:inherit] font-semibold text-ink">{children}</code>;
