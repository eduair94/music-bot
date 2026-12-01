"use client";

/**
 * Locale-aware versions of the display helpers in @/lib/dash/format, for the
 * Player and Activity screens. Times follow the viewer's clock (browser time
 * zone), numbers and dates the page's language; the short English words
 * ("2 min ago", "45 min") come from the `activity.format` messages.
 */
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { dayDate } from "./chart";

export function useDashFormat() {
  const locale = useLocale();
  const t = useTranslations("activity.format");

  return useMemo(() => {
    const number = new Intl.NumberFormat(locale);
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
    const clockFmt = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false });

    return {
      locale,
      /** 12,345 / 12.345 / 12 345 */
      count: (n: number) => number.format(n),
      /** 33 → "33%" / "33 %" */
      percent: (pct: number) => percent.format(pct / 100),
      /** Wall clock "01:47" on the viewer's clock. */
      clock: (epochMs: number) => clockFmt.format(new Date(epochMs)),
      /** Listening time as "45 min" or "61 h". */
      listening: (ms: number) => {
        const minutes = Math.round(ms / 60000);
        return minutes < 120 ? t("minutes", { count: minutes }) : t("hours", { count: Math.round(minutes / 60) });
      },
      /** "just now", "2 min ago", "yesterday", or a date. */
      ago: (iso: string, now = Date.now()) => {
        const diff = Math.max(0, now - new Date(iso).getTime());
        const min = Math.round(diff / 60000);
        if (min < 1) return t("justNow");
        if (min < 60) return t("minutesAgo", { count: min });
        const h = Math.round(min / 60);
        if (h < 24) return t("hoursAgo", { count: h });
        const d = Math.round(h / 24);
        if (d === 1) return t("yesterday");
        if (d < 7) return t("daysAgo", { count: d });
        return new Date(iso).toLocaleDateString(locale);
      },
      /** A "2026-11-27" day key as a short date ("Fri 27 Nov"). */
      day: (key: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
        dayDate(key).toLocaleDateString(locale, opts),
      /** Any date/time with explicit options. */
      dateTime: (value: string | number | Date, opts: Intl.DateTimeFormatOptions) => new Date(value).toLocaleString(locale, opts),
    };
  }, [locale, t]);
}

export type DashFormat = ReturnType<typeof useDashFormat>;
