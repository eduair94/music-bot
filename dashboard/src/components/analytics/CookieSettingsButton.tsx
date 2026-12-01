"use client";

import { ANALYTICS_ENABLED, CONSENT_OPEN_EVENT } from "@/lib/analytics/config";
import { useTranslations } from "next-intl";

/** Reopens the consent dialog. Renders nothing when no analytics tool is configured. */
export default function CookieSettingsButton({ className }: { className?: string }) {
  const t = useTranslations("common.cookies");
  if (!ANALYTICS_ENABLED) return null;
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event(CONSENT_OPEN_EVENT))} className={className}>
      {t("settings")}
    </button>
  );
}
