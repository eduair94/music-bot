"use client";

import { track } from "@/lib/analytics/track";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, LOCALE_INFO, LOCALES, isLocale } from "@/i18n/locales";
import { usePathname } from "@/i18n/navigation";
import { localizedPath } from "@/i18n/seo";
import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

/**
 * Language picker. Picking a language stores it in the NEXT_LOCALE cookie (so
 * English pages stop sending this visitor to their browser language) and loads
 * the same page in the new language: /install ↔ /es/install. A full navigation,
 * not a client transition, so no cached router entry keeps the old language.
 * A native <select> keeps it keyboard, screen-reader and mobile friendly.
 */
export default function LocaleSwitcher({
  className = "",
  selectClassName = "",
  showIcon = true,
  tone = "dark",
}: {
  className?: string;
  selectClassName?: string;
  showIcon?: boolean;
  /** Colours of the native option list: "dark" for the coal landing, "light" for the paper dashboard. */
  tone?: "dark" | "light";
}) {
  const t = useTranslations("common");
  const locale = useLocale();
  const pathname = usePathname();
  const id = useId();
  const [pending, setPending] = useState(false);

  function change(next: string) {
    if (!isLocale(next) || next === locale) return;
    setPending(true);
    track("language_switch", { from: locale, to: next });
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax${secure}`;
    window.location.assign(`${localizedPath(next, pathname)}${window.location.search}${window.location.hash}`);
  }

  return (
    // Callers may hide it per breakpoint ("hidden lg:inline-flex"); only add a display when they set none.
    <div className={`relative items-center ${/(^|\s)(hidden|flex|inline-flex|grid|block)(\s|$)/.test(className) ? "" : "inline-flex"} ${className}`}>
      <label htmlFor={id} className="sr-only">
        {t("language")}
      </label>
      {showIcon && (
        <Languages
          className="pointer-events-none absolute start-2.5 h-4 w-4 opacity-70"
          aria-hidden="true"
        />
      )}
      <select
        id={id}
        value={locale}
        disabled={pending}
        aria-busy={pending || undefined}
        onChange={(e) => change(e.target.value)}
        className={`cursor-pointer appearance-none bg-transparent ${showIcon ? "ps-8" : "ps-3"} pe-3 ${selectClassName}`}
      >
        {LOCALES.map((code) => (
          <option
            key={code}
            value={code}
            lang={code}
            className={tone === "dark" ? "bg-[#1c1917] text-[#f5f0e6]" : "bg-white text-[#151515]"}
          >
            {LOCALE_INFO[code].name}
          </option>
        ))}
      </select>
    </div>
  );
}
