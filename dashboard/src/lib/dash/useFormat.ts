"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

/**
 * Locale-aware versions of the display helpers in ./format.ts, for dashboard
 * client components (they read the `dash` namespace, which every dashboard
 * page receives). `fmtMs`/`trackMs`/`livePosition` stay in ./format.ts: they
 * are not language-dependent.
 */
export function useDashFormat() {
  const locale = useLocale();
  const t = useTranslations("dash.format");

  return useMemo(() => {
    const number = new Intl.NumberFormat(locale);
    const list = locale === "en" ? null : new Intl.ListFormat(locale, { style: "long", type: "conjunction" });
    return {
      /** 12,345 / 12.345 / 12 345 */
      count: (n: number) => number.format(n),
      /** Wall clock "01:47". */
      clock: (epochMs: number) =>
        new Date(epochMs).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false }),
      /** Listening time as "45 min" or "61 h". */
      listening: (ms: number) => {
        const minutes = Math.round(ms / 60000);
        return minutes < 120 ? t("minutes", { count: minutes }) : t("hours", { count: Math.round(minutes / 60) });
      },
      /** "2 min ago", "yesterday", or a date. */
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
      /** A date, by default "Nov 27, 2026" in the viewer's language. */
      date: (value: string | number | Date, options: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) =>
        new Date(value).toLocaleDateString(locale, options),
      /** "Bypass 2, Bypass 3 and Bypass 4" (English keeps no serial comma; other languages use Intl.ListFormat). */
      list: (names: string[]) => {
        if (list) return list.format(names);
        if (names.length <= 1) return names[0] ?? "";
        return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      },
    };
  }, [locale, t]);
}

export type DashFormat = ReturnType<typeof useDashFormat>;
