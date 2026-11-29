"use client";

/**
 * A page's hook into the guided tours (TourProvider, in the dashboard layout).
 * Call it once the page's data is known: with `dataReady` true the page
 * registers (the top bar shows "?") and, on a first visit, its tour starts on
 * its own after the page settles, never over skeletons and never while a
 * dialog or the assistant panel is open (it waits for them to close).
 */

import { useCallback, useEffect } from "react";
import { useTourContext } from "./TourProvider";
import { TOURS, type TourPage } from "./tours";

/** Time for the page to settle (fonts, entrance motion) before a tour starts on its own. */
const SETTLE_MS = 700;
/** How often to look again while a dialog holds the tour back. */
const RETRY_MS = 1000;

export function useTour(page: TourPage, { dataReady }: { dataReady: boolean }): { start(): void; available: boolean } {
  const { register, start: startPage, autoStart } = useTourContext();
  const available = dataReady && TOURS[page].length > 0;

  useEffect(() => (available ? register(page) : undefined), [available, page, register]);

  useEffect(() => {
    if (!available) return;
    let timer = setTimeout(function attempt() {
      if (autoStart(page, { dataReady: true }) === "wait") timer = setTimeout(attempt, RETRY_MS);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [available, page, autoStart]);

  const start = useCallback(() => startPage(page), [page, startPage]);
  return { start, available };
}

/** useTour for a server-rendered page: `<PageTour page="servers" dataReady={!error} />`. Renders nothing. */
export function PageTour({ page, dataReady }: { page: TourPage; dataReady: boolean }): null {
  useTour(page, { dataReady });
  return null;
}
