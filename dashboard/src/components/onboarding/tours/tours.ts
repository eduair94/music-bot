/**
 * The tour registry: which elements each page's tour points at, in order.
 * A step's `target` is the value of a `data-tour` attribute on the page
 * (`<page>.<id>`); its copy is `onboarding.tours.<page>.<id>` (title, body) in
 * messages/en/onboarding.json, translated when the tour starts. Every tour ends on
 * ASSISTANT_STEP, which points at the assistant bubble when it is on screen
 * and sits in the middle of the page when it is not.
 *
 * Adding a tour: give the page's elements `data-tour="<page>.<id>"`, list the
 * steps here (3 to 6 including the handoff), and call
 * `useTour("<page>", { dataReady })` from the page once its data has loaded.
 */

import type onboarding from "../../../../messages/en/onboarding.json";

export const TOUR_PAGES = ["servers", "fleet", "player", "permissions", "settings", "activity"] as const;

export type TourPage = (typeof TOUR_PAGES)[number];

type TourCopy = (typeof onboarding)["tours"];

/** A `data-tour` value with copy: `assistant`, or `<page>.<id>` for an id under `tours.<page>`. */
export type TourTarget = "assistant" | { [P in TourPage]: `${P}.${keyof TourCopy[P] & string}` }[TourPage];

export interface TourStep {
  /** The `data-tour` value of the element the step points at; also its copy's key under `onboarding.tours`. */
  target: TourTarget;
}

/** A step as the popover shows it: the copy already translated. */
export interface ShownStep {
  target: string;
  title: string;
  body: string;
}

/** `data-tour` on the assistant bubble (components/assistant/AssistantDock.tsx). */
export const ASSISTANT_TARGET = "assistant";

export const ASSISTANT_STEP: TourStep = Object.freeze({ target: ASSISTANT_TARGET });

const step = (target: Exclude<TourTarget, "assistant">): TourStep => ({ target });

export const TOURS: Record<TourPage, TourStep[]> = {
  servers: [
    step("servers.list"),
    step("servers.stages"),
    step("servers.invite"),
    ASSISTANT_STEP,
  ],
  // Width-specific targets come in pairs, because only the first match for a target is looked at (a
  // hidden first match would skip the step): `fleet.stages`, `fleet.now` and `fleet.set` live in the
  // wide bill (hidden below md) and `fleet.rows` in the phone list (hidden from md up); `settings.nav`
  // is the wide side list and `settings.chips` the phone chips (hidden from lg up). Whichever is
  // hidden is skipped, so each width sees its own version.
  fleet: [
    step("fleet.stages"),
    step("fleet.rows"),
    step("fleet.now"),
    step("fleet.set"),
    step("fleet.invite"),
    ASSISTANT_STEP,
  ],
  player: [
    step("player.tabs"),
    step("player.deck"),
    step("player.seek"),
    step("player.queue"),
    step("player.add"),
    ASSISTANT_STEP,
  ],
  permissions: [
    step("permissions.matrix"),
    step("permissions.djs"),
    step("permissions.check"),
    ASSISTANT_STEP,
  ],
  settings: [
    step("settings.nav"),
    step("settings.chips"),
    step("settings.field"),
    step("settings.stages"),
    ASSISTANT_STEP,
  ],
  activity: [
    step("activity.period"),
    step("activity.daily"),
    step("activity.top"),
    step("activity.logs"),
    ASSISTANT_STEP,
  ],
};
