/**
 * Every word the guided tours show, in English, in one place so it can move
 * into messages/en.json with the rest of the onboarding copy (strings.ts).
 * A sibling of strings.ts rather than part of it: the tour registry loads with
 * the dashboard layout on every page, and strings.ts pulls in the settings
 * model. Pure: no imports.
 *
 * One plain sentence per step (spec §7). Step copy is keyed by page, then by
 * the `<page>.<id>` target's id; tours.ts puts the steps in order.
 */

export interface TourCopy {
  title: string;
  body: string;
}

/** The popover's controls and the top bar's replay button. */
export const TOUR_UI = {
  replay: "Tour this page",
  next: "Next",
  back: "Back",
  done: "Done",
  skip: "Skip tour",
  close: "Close tour",
  askAssistant: "Ask the assistant",
  /** driver.js fills in the numbers. */
  progress: "{{current}} of {{total}}",
} as const;

/** The last step of every tour: the site assistant's bubble ("Ask Bypass"). */
export const ASSISTANT_COPY: TourCopy = {
  title: "Still stuck? Ask the assistant",
  body: "Ask the assistant how to set something up, or press ? at the top to see this tour again.",
};

export const TOUR_COPY = {
  servers: {
    list: {
      title: "Your servers",
      body: "These are the servers Bypass is in: open one to run its player, queue, permissions and settings.",
    },
    stages: {
      title: "One lane per bot",
      body: "Each colour is one Bypass bot, and a solid lane means it is playing right now, with the song and the voice channel.",
    },
    invite: {
      title: "Add Bypass to a server",
      body: "Invite Bypass to another server where you have Manage Server and it shows up in this list.",
    },
  },
} as const satisfies Record<string, Record<string, TourCopy>>;
