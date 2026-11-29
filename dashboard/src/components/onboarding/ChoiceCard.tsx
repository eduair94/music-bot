"use client";

/**
 * One option of a wizard step: a native radio (so arrow keys move between the
 * options and screen readers announce "1 of 3, selected") dressed as a card.
 * The chosen card gets a full ink border and a filled mark; nothing floats.
 */
import type { ReactNode } from "react";
import { cx } from "../fest/ui";

export function ChoiceCard({
  name,
  value,
  checked,
  onSelect,
  title,
  description,
  badge,
  media,
  footnote,
}: {
  name: string;
  value: string;
  checked: boolean;
  onSelect: () => void;
  title: string;
  description?: ReactNode;
  badge?: ReactNode;
  media?: ReactNode;
  /** A quieter second line (e.g. why this one is recommended). */
  footnote?: ReactNode;
}) {
  return (
    <label
      className={cx(
        "relative flex cursor-pointer items-start gap-3 rounded-[4px] bg-paper/70 transition-colors duration-150",
        "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink",
        // A 2px rule when chosen (padding trimmed so nothing shifts); printed, so no shadow.
        checked ? "border-2 border-ink p-[15px]" : "border border-ink/25 p-4 hover:border-ink",
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onSelect} className="sr-only" />
      <span
        aria-hidden
        className={cx(
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-ink",
          checked ? "bg-ink" : "bg-paper",
        )}
      >
        {checked ? <span className="h-2 w-2 rounded-full bg-stock" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[16px] font-semibold leading-tight text-ink">{title}</span>
          {badge}
        </span>
        {description ? <span className="mt-1 block text-[14px] leading-snug text-ink-2">{description}</span> : null}
        {footnote ? <span className="mt-1.5 block text-[13px] leading-snug text-ink-3">{footnote}</span> : null}
      </span>
      {media ? <span className="hidden shrink-0 sm:block">{media}</span> : null}
    </label>
  );
}

/** The ink "Recommended" verdict chip. */
export function RecommendedBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 items-center rounded-[3px] bg-ink px-1.5 text-[11.5px] font-semibold uppercase leading-none tracking-[0.06em] text-stock">
      {children}
    </span>
  );
}
