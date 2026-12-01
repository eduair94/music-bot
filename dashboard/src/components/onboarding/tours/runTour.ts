/**
 * The driver.js side of a tour. TourProvider imports this module with a
 * dynamic `import()` the first time a tour starts, so driver.js, its CSS and
 * the fest skin for it (tour.css) are in no page's first load.
 *
 * Endings: Esc, the close button, a click outside, "Skip tour", or the page
 * going away are a skip; "Done" or "Ask the assistant" on the last step
 * complete it (tourState.ts `tourOutcome`, tested there). Either way the
 * caller's `onEnd` runs once, and it marks the page done (`finishTour`).
 * driver.js hands focus back to whatever had it when the tour started.
 */

import { driver, type DriveStep, type PopoverDOM } from "driver.js";
import "driver.js/dist/driver.css";
import { Anybody, Public_Sans } from "next/font/google";
import { ASSISTANT_OPEN_EVENT } from "../../assistant/widget";
import "./tour.css";
import { targetSelector, tourOutcome, type TourOutcome } from "./tourState";
import { ASSISTANT_TARGET, type ShownStep } from "./tours";

// The popover lives on <body>, outside the dashboard's `.fest` wrapper that
// carries the faces, so it brings its own (as the assistant panel does).
const publicSans = Public_Sans({ subsets: ["latin"], display: "swap", variable: "--font-public", preload: false });
const anybody = Anybody({ subsets: ["latin"], axes: ["wdth"], display: "swap", variable: "--font-anybody", preload: false });

export type { TourOutcome };

/** The popover's controls, translated (`onboarding.tourUi`); `progress` keeps driver.js's `{{current}}` / `{{total}}`. */
export interface TourUi {
  next: string;
  back: string;
  done: string;
  skip: string;
  close: string;
  askAssistant: string;
  progress: string;
}

export interface TourHandle {
  /** Ends the tour as a skip (the page is going away); a no-op once it has ended. */
  destroy(): void;
}

const CLOSE_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const ASK_ICON =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

/** driver.js sets title and description as HTML; tour copy is plain text (it may say `/play <song>`). */
const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The step's element if it is on the page with a size, else null (driver.js then centres the popover). */
function visibleElement(target: string): Element | null {
  const el = document.querySelector(targetSelector(target));
  const rect = el?.getBoundingClientRect();
  return el && rect && rect.width > 0 && rect.height > 0 ? el : null;
}

function popoverButton(label: string, className: string, icon = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.innerHTML = `${icon}<span>${escapeHtml(label)}</span>`;
  return b;
}

/** Page shortcuts on single keys ("/" opens the add-song drawer) stay quiet while the tour is up. */
function swallowShortcuts(e: KeyboardEvent): void {
  if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
}

export function runTour({ steps, ui, onEnd }: { steps: ShownStep[]; ui: TourUi; onEnd: (outcome: TourOutcome) => void }): TourHandle {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let chosen: TourOutcome | null = null;
  let askAssistant = false;
  let ended = false;

  /** `reason`: driver.js's destroy reason ("api" when the tour's own code ended it). */
  const finish = (reason: string | undefined) => {
    if (ended) return;
    ended = true;
    window.removeEventListener("keydown", swallowShortcuts, true);
    onEnd(tourOutcome(reason, chosen));
    // After driver.js has restored focus, so the panel's own focus wins.
    if (askAssistant) window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT));
  };

  const endWith = (outcome: TourOutcome, ask = false) => {
    if (ended) return;
    chosen = outcome;
    askAssistant = ask;
    tour.destroy();
    finish("api"); // driver.js skips onDestroyed when it had no active step
  };

  const decorate = (popover: PopoverDOM, handoff: boolean) => {
    // Modal while it is up: the page behind is blocked and focus stays in the popover.
    popover.wrapper.setAttribute("aria-modal", "true");
    popover.closeButton.innerHTML = CLOSE_ICON;
    if (handoff) {
      const ask = popoverButton(ui.askAssistant, "bypass-tour-ask", ASK_ICON);
      ask.addEventListener("click", () => endWith("complete", true));
      popover.wrapper.insertBefore(ask, popover.footer);
    } else {
      const skip = popoverButton(ui.skip, "bypass-tour-skip");
      skip.addEventListener("click", () => endWith("skip"));
      popover.footer.insertBefore(skip, popover.footerButtons);
    }
  };

  const driveSteps: DriveStep[] = steps.map((step, index) => ({
    // Looked up when the step shows, so a re-rendered page still resolves; null centres the popover.
    element: (() => visibleElement(step.target)) as () => Element,
    popover: {
      title: escapeHtml(step.title),
      description: escapeHtml(step.body),
      showButtons: index === 0 ? ["next", "close"] : ["next", "previous", "close"],
      onPopoverRender: (popover) => decorate(popover, step.target === ASSISTANT_TARGET),
    },
  }));

  const tour = driver({
    steps: driveSteps,
    animate: !reduced,
    smoothScroll: !reduced,
    overlayColor: "#151515",
    overlayOpacity: 0.55,
    stagePadding: 6,
    stageRadius: 4,
    popoverOffset: 10,
    // The tour explains; the highlighted element is not clickable (a server row would navigate away).
    disableActiveInteraction: true,
    showProgress: true,
    progressText: ui.progress,
    nextBtnText: ui.next,
    prevBtnText: ui.back,
    doneBtnText: ui.done,
    closeBtnLabel: ui.close,
    popoverClass: `bypass-tour ${publicSans.variable} ${anybody.variable}`,
    onDestroyed: (_element, _step, { reason }) => finish(reason),
  });

  window.addEventListener("keydown", swallowShortcuts, true);
  tour.drive();
  return { destroy: () => endWith("skip") };
}
