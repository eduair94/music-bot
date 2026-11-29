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
  // Width-specific targets come in pairs, because only the first match for a target is looked at (a
  // hidden first match would skip the step): `fleet.stages`, `fleet.now` and `fleet.set` live in the
  // wide bill (hidden below md) and `fleet.rows` in the phone list (hidden from md up); `settings.nav`
  // is the wide side list and `settings.chips` the phone chips (hidden from lg up). Whichever is
  // hidden is skipped, so each width sees its own version.
  fleet: [
    step("fleet.stages", TOUR_COPY.fleet.stages),
    step("fleet.rows", TOUR_COPY.fleet.rows),
    step("fleet.now", TOUR_COPY.fleet.now),
    step("fleet.set", TOUR_COPY.fleet.set),
    step("fleet.invite", TOUR_COPY.fleet.invite),
    ASSISTANT_STEP,
  ],
  player: [
    step("player.tabs", TOUR_COPY.player.tabs),
    step("player.deck", TOUR_COPY.player.deck),
    step("player.seek", TOUR_COPY.player.seek),
    step("player.queue", TOUR_COPY.player.queue),
    step("player.add", TOUR_COPY.player.add),
    ASSISTANT_STEP,
  ],
  permissions: [
    step("permissions.matrix", TOUR_COPY.permissions.matrix),
    step("permissions.djs", TOUR_COPY.permissions.djs),
    step("permissions.check", TOUR_COPY.permissions.check),
    ASSISTANT_STEP,
  ],
  settings: [
    step("settings.nav", TOUR_COPY.settings.nav),
    step("settings.chips", TOUR_COPY.settings.chips),
    step("settings.field", TOUR_COPY.settings.field),
    step("settings.stages", TOUR_COPY.settings.stages),
    ASSISTANT_STEP,
  ],
  activity: [
    step("activity.period", TOUR_COPY.activity.period),
    step("activity.daily", TOUR_COPY.activity.daily),
    step("activity.top", TOUR_COPY.activity.top),
    step("activity.logs", TOUR_COPY.activity.logs),
    ASSISTANT_STEP,
  ],
};
