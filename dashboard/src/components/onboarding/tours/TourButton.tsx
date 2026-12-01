"use client";

import { CircleHelp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTourContext } from "./TourProvider";

/** The top bar's "?": replays this page's tour. Rendered only on a page that has one, once its data is in. */
export function TourButton({ className }: { className?: string }) {
  const t = useTranslations("onboarding");
  const { current, start } = useTourContext();
  if (!current) return null;
  return (
    <button type="button" onClick={() => start(current)} aria-label={t("tourUi.replay")} title={t("tourUi.replay")} className={className}>
      <CircleHelp size={18} aria-hidden />
    </button>
  );
}
