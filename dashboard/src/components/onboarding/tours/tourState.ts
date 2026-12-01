/**
 * The tours' decisions, kept apart from React and driver.js so they can be
 * tested: what the browser remembers, when a tour may start on its own, and
 * which steps can show on the page as it is laid out right now.
 *
 * State lives in localStorage `bypass_tours_v1` as `{ "<page>": "done" }`.
 * When storage is missing, throws, or cannot be written (private modes),
 * tours never start on their own: a page that cannot remember the tour would
 * otherwise show it on every visit. The "?" button still works.
 */

import { ASSISTANT_TARGET, TOUR_PAGES, type TourPage } from "./tours";

export const TOURS_KEY = "bypass_tours_v1";
const PROBE_KEY = `${TOURS_KEY}:probe`;

/** Window event sent once a tour has ended and been marked done (`detail.page`), e.g. for the getting-started checklist. */
export const TOUR_DONE_EVENT = "bypass:tour-done";

export type TourStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ToursDone = Partial<Record<TourPage, "done">>;

/** `window.localStorage`, or null when there is none or touching it throws (blocked site data). */
export function browserStorage(): TourStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parse(raw: string | null): ToursDone {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: ToursDone = {};
  for (const page of TOUR_PAGES) if ((value as Record<string, unknown>)[page] === "done") out[page] = "done";
  return out;
}

/** The pages whose tour is done, or null when storage is unavailable or throws. */
export function readTours(storage: TourStorage | null = browserStorage()): ToursDone | null {
  if (!storage) return null;
  try {
    return parse(storage.getItem(TOURS_KEY));
  } catch {
    return null;
  }
}

/** Remembers that the page's tour was finished or dismissed. False when it could not be saved. */
export function markDone(page: TourPage, storage: TourStorage | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    const done = parse(storage.getItem(TOURS_KEY));
    done[page] = "done";
    storage.setItem(TOURS_KEY, JSON.stringify(done));
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ endings

/** How a tour ended, for analytics: finished ("Done", "Ask the assistant") or skipped. */
export type TourOutcome = "complete" | "skip";

/**
 * A tour's outcome from driver.js's destroy reason (its `DestroyReason`,
 * taken as a plain string so this module stays free of driver.js): only
 * "done", the last step's Done button, completes. Esc ("escape"), the close
 * button, a click outside ("overlay"), a replaced tour and the page going
 * away ("api") are a skip. `chosen` is what one of the tour's own buttons
 * already decided ("Skip tour", "Ask the assistant"); it wins.
 */
export function tourOutcome(reason: string | undefined, chosen: TourOutcome | null = null): TourOutcome {
  if (chosen) return chosen;
  return reason === "done" ? "complete" : "skip";
}

/**
 * The bookkeeping of every ending, whatever the outcome: the page's tour is
 * marked done (so a tour left with Esc never comes back on its own) and the
 * analytics event to send is named. `saved` is false when storage could not
 * keep it.
 */
export function finishTour(
  page: TourPage,
  outcome: TourOutcome,
  storage: TourStorage | null = browserStorage(),
): { event: "tour_complete" | "tour_skip"; saved: boolean } {
  return { event: outcome === "complete" ? "tour_complete" : "tour_skip", saved: markDone(page, storage) };
}

/** Whether a write would stick; leaves nothing behind. Also decides whether the getting-started prompts may show. */
export function writable(storage: TourStorage): boolean {
  try {
    storage.setItem(PROBE_KEY, "1");
    storage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the page's tour should start on its own now: storage works (reads
 * and writes), the tour is not done, the page's data has loaded, and no
 * dialog or the assistant panel is open.
 */
export function shouldAutoStart(
  page: TourPage,
  { storage, dataReady, dialogOpen }: { storage: TourStorage | null; dataReady: boolean; dialogOpen: boolean },
): boolean {
  if (!dataReady || dialogOpen || !storage) return false;
  const done = readTours(storage);
  if (done === null || done[page] === "done") return false;
  return writable(storage);
}

// ------------------------------------------------------------ the page

/** The bit of `document` the step filter needs (a fake one in tests). */
export interface TourDoc {
  querySelector(selector: string): { getBoundingClientRect(): { width: number; height: number } } | null;
}

export const targetSelector = (target: string): string => `[data-tour="${target}"]`;

/** Steps whose target is on the page with a size; a missing or zero-size one (hidden at this width) is dropped. */
export function filterVisibleSteps<S extends { target: string }>(steps: S[], doc: TourDoc): S[] {
  return steps.filter((step) => {
    const rect = doc.querySelector(targetSelector(step.target))?.getBoundingClientRect();
    return !!rect && rect.width > 0 && rect.height > 0;
  });
}

/**
 * The steps a tour can show right now: the visible page steps, then the
 * assistant handoff, which always stays (it sits mid-page when the bubble is
 * not on screen). Empty when no page step is visible: that tour does not start.
 */
export function playableSteps<S extends { target: string }>(steps: S[], doc: TourDoc): S[] {
  const page = filterVisibleSteps(
    steps.filter((s) => s.target !== ASSISTANT_TARGET),
    doc,
  );
  const handoff = steps.find((s) => s.target === ASSISTANT_TARGET);
  return page.length ? (handoff ? [...page, handoff] : page) : [];
}

// ------------------------------------------------------------ dialogs

const DIALOGS = 'dialog[open], [role="dialog"], [role="alertdialog"]';

/**
 * Whether a dialog is up: any shown `<dialog open>` or `role="dialog"` /
 * `"alertdialog"` element, which covers the modals (aria-modal) and the
 * assistant's floating panel (hidden while closed). Skipped: elements inside
 * `[hidden]` or not rendered, non-modal banners (`aria-modal="false"`, the
 * consent banner), and the tour's own popover.
 */
export function isDialogOpen(doc: Pick<Document, "querySelectorAll">): boolean {
  for (const el of Array.from(doc.querySelectorAll(DIALOGS))) {
    if (el.classList.contains("driver-popover")) continue;
    if (el.getAttribute("aria-modal") === "false") continue;
    if (el.closest("[hidden]")) continue;
    if (el.getClientRects().length === 0) continue;
    return true;
  }
  return false;
}
