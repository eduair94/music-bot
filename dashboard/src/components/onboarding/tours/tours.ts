/**
 * The tour registry: which elements each page's tour points at, in order.
 * A step's `target` is the value of a `data-tour` attribute on the page
 * (`<page>.<id>`); the copy lives in ../tourStrings.ts. Every tour ends on
 * ASSISTANT_STEP, which points at the assistant bubble when it is on screen
 * and sits in the middle of the page when it is not.
 *
 * Adding a tour: give the page's elements `data-tour="<page>.<id>"`, list the
 * steps here (3 to 6 including the handoff), and call
 * `useTour("<page>", { dataReady })` from the page once its data has loaded.
 */

import { ASSISTANT_COPY, TOUR_COPY, type TourCopy } from "../tourStrings";

export const TOUR_PAGES = ["servers", "fleet", "player", "permissions", "settings", "activity"] as const;

export type TourPage = (typeof TOUR_PAGES)[number];

export interface TourStep {
  /** The `data-tour` value of the element the step points at. */
  target: string;
  title: string;
  body: string;
}

/** `data-tour` on the assistant bubble (components/assistant/AssistantDock.tsx). */
export const ASSISTANT_TARGET = "assistant";

export const ASSISTANT_STEP: TourStep = Object.freeze({ target: ASSISTANT_TARGET, ...ASSISTANT_COPY });

const step = (target: string, copy: TourCopy): TourStep => ({ target, title: copy.title, body: copy.body });

export const TOURS: Record<TourPage, TourStep[]> = {
  servers: [
    step("servers.list", TOUR_COPY.servers.list),
    step("servers.stages", TOUR_COPY.servers.stages),
    step("servers.invite", TOUR_COPY.servers.invite),
    ASSISTANT_STEP,
  ],
  fleet: [],
  player: [],
  permissions: [],
  settings: [],
  activity: [],
};
