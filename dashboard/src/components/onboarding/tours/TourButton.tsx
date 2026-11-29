"use client";

import { CircleHelp } from "lucide-react";
import { TOUR_UI } from "../tourStrings";
import { useTourContext } from "./TourProvider";

/** The top bar's "?": replays this page's tour. Rendered only on a page that has one, once its data is in. */
export function TourButton({ className }: { className?: string }) {
  const { current, start } = useTourContext();
  if (!current) return null;
  return (
    <button type="button" onClick={() => start(current)} aria-label={TOUR_UI.replay} title={TOUR_UI.replay} className={className}>
      <CircleHelp size={18} aria-hidden />
    </button>
  );
}
