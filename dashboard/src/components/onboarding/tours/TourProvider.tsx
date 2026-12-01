"use client";

/**
 * Runs the guided tours for the dashboard layout. Pages say they have a tour
 * with useTour (or <PageTour>), which registers the page once its data has
 * loaded: that shows the top bar's "?" button and lets the tour start on its
 * own on a first visit. One tour runs at a time.
 *
 * Starting a tour finds the steps that can show at this width, then loads
 * driver.js (runTour) with a dynamic import, so neither it nor its CSS is in
 * any page's first load. Every ending marks the page done in localStorage and
 * sends `tour_complete` or `tour_skip`; focus goes back where it was.
 */

import { track } from "@/lib/analytics/track";
import { useTranslations } from "next-intl";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { TourHandle, TourUi } from "./runTour";
import { browserStorage, finishTour, isDialogOpen, playableSteps, shouldAutoStart, TOUR_DONE_EVENT } from "./tourState";
import { TOURS, type ShownStep, type TourPage, type TourStep } from "./tours";

/** `wait`: only an open dialog held it back, so ask again shortly. */
export type AutoStartResult = "started" | "wait" | "no";

interface TourContextValue {
  /** The page whose tour the "?" button replays, or null when this page has none (or its data is loading). */
  current: TourPage | null;
  /** Marks the page as on screen with its data loaded; returns the undo. */
  register: (page: TourPage) => () => void;
  /** Starts the page's tour (the "?" button, a checklist step). Does nothing when one is running or no step can show. */
  start: (page: TourPage) => void;
  /** Starts the page's tour on its own if shouldAutoStart allows it; at most once per page per load. */
  autoStart: (page: TourPage, opts: { dataReady: boolean }) => AutoStartResult;
}

const noop = () => {};

const TourContext = createContext<TourContextValue>({
  current: null,
  register: () => noop,
  start: noop,
  autoStart: () => "no",
});

export function useTourContext(): TourContextValue {
  return useContext(TourContext);
}

/** After driver.js has put focus back: only when nothing holds it (the assistant panel may have taken it). */
function restoreFocus(previous: HTMLElement | null) {
  requestAnimationFrame(() => {
    const now = document.activeElement;
    if (now && now !== document.body) return;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  });
}

export function TourProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("onboarding");
  const [current, setCurrent] = useState<TourPage | null>(null);
  // How many mounted callers registered each page, in registration order (one page is on screen at a time).
  const registered = useRef(new Map<TourPage, number>());
  const active = useRef<{ page: TourPage; handle: TourHandle | null } | null>(null);
  const autoTried = useRef(new Set<TourPage>());

  const launch = useCallback(async (page: TourPage): Promise<boolean> => {
    if (active.current || playableSteps(TOURS[page], document).length === 0) return false;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const session: { page: TourPage; handle: TourHandle | null } = { page, handle: null };
    active.current = session;

    let runTour: (typeof import("./runTour"))["runTour"];
    try {
      ({ runTour } = await import("./runTour"));
    } catch {
      // A chunk gone after a deploy: no tour, no crash.
      active.current = null;
      return false;
    }

    // The page may have gone while the code arrived, or its layout changed: look again.
    const steps = playableSteps(TOURS[page], document);
    if (active.current !== session || !registered.current.get(page) || steps.length === 0) {
      if (active.current === session) active.current = null;
      return false;
    }

    // The copy, in the page's language: `tours.<target>` (title, body) and the popover's controls.
    const shown: ShownStep[] = steps.map((s: TourStep) => ({
      target: s.target,
      title: t(`tours.${s.target}.title`),
      body: t(`tours.${s.target}.body`),
    }));
    const ui: TourUi = {
      next: t("tourUi.next"),
      back: t("tourUi.back"),
      done: t("tourUi.done"),
      skip: t("tourUi.skip"),
      close: t("tourUi.close"),
      askAssistant: t("tourUi.askAssistant"),
      // driver.js fills in the numbers.
      progress: t("tourUi.progress", { current: "{{current}}", total: "{{total}}" }),
    };

    try {
      session.handle = runTour({
        steps: shown,
        ui,
        onEnd: (outcome) => {
          if (active.current === session) active.current = null;
          // Every ending (Esc included) marks the page done.
          const { event } = finishTour(page, outcome);
          window.dispatchEvent(new CustomEvent(TOUR_DONE_EVENT, { detail: { page } }));
          track(event, { page });
          restoreFocus(previous);
        },
      });
    } catch {
      if (active.current === session) active.current = null;
      return false;
    }
    track("tour_start", { page });
    return true;
  }, [t]);

  const register = useCallback((page: TourPage) => {
    const map = registered.current;
    map.set(page, (map.get(page) ?? 0) + 1);
    setCurrent(page);
    return () => {
      const left = (map.get(page) ?? 1) - 1;
      if (left > 0) {
        map.set(page, left);
        return;
      }
      map.delete(page);
      // The page went away mid-tour (navigation): end it rather than leave its overlay behind.
      if (active.current?.page === page) active.current.handle?.destroy();
      setCurrent((cur) => (cur === page ? (Array.from(map.keys()).at(-1) ?? null) : cur));
    };
  }, []);

  const start = useCallback((page: TourPage) => void launch(page), [launch]);

  const autoStart = useCallback(
    (page: TourPage, { dataReady }: { dataReady: boolean }): AutoStartResult => {
      if (autoTried.current.has(page) || active.current) return "no";
      const storage = browserStorage();
      const dialogOpen = isDialogOpen(document);
      if (shouldAutoStart(page, { storage, dataReady, dialogOpen })) {
        // Once per load even when it cannot show (no visible step): never a retry loop.
        autoTried.current.add(page);
        void launch(page);
        return "started";
      }
      return dialogOpen && shouldAutoStart(page, { storage, dataReady, dialogOpen: false }) ? "wait" : "no";
    },
    [launch],
  );

  const value = useMemo(() => ({ current, register, start, autoStart }), [current, register, start, autoStart]);
  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}
