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
  body: "Ask the assistant how to set something up, or use the ? button at the top to see this tour again.",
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
  // The Fleet page reads like a festival bill (its timetable, as the page's "Add to the bill" says): bots are
  // stages, songs are blocks, the red line is now. Whichever step opens the tour (stages wide, rows at 400 px)
  // explains "bill".
  fleet: {
    stages: {
      title: "One column per bot",
      body: "This page is like a festival bill (a timetable): each column is one Bypass bot, called a stage, and each bot plays in its own voice channel.",
    },
    rows: {
      title: "One row per bot",
      body: "This page is like a festival bill (a timetable): each row is one Bypass bot, called a stage, with the song it is playing now and how much time is left.",
    },
    now: {
      title: "The red line is right now",
      body: "Whatever sits on the red line is playing at this moment, what is above it has already played, and what is below it plays next.",
    },
    set: {
      title: "A block is a song",
      body: "Each coloured block is one song: the block on the red line is playing now and the blocks below it are waiting in the queue.",
    },
    invite: {
      title: "Add another bot",
      body: "To play in more voice channels at once, add another Bypass bot with the button here (you need the Manage Server permission).",
    },
  },
  player: {
    tabs: {
      title: "Pick a bot",
      body: "Each tab is one Bypass bot, called a stage, so switch tabs to control music in a different voice channel.",
    },
    deck: {
      title: "The control deck",
      body: "This is the control deck for the song playing now: pause, skip, repeat, change the volume or add effects.",
    },
    seek: {
      title: "Jump around in the song",
      body: "Click or tap anywhere on this bar to jump to that part of the song.",
    },
    queue: {
      title: "The queue",
      body: "These are the songs waiting to play, in order: drag one to move it, or open its menu to play it now or remove it.",
    },
    add: {
      title: "Add songs",
      body: "Press this to search for a song or paste a link, or type /play and a song name in Discord.",
    },
  },
  permissions: {
    matrix: {
      title: "Pick who can do what",
      body: "Each row below is something people can do with the bot: give it to Everyone, DJs or Admins, then press Save.",
    },
    djs: {
      title: "Choose your DJs",
      body: "Add a Discord role here, like @DJ, and everyone with that role counts as a DJ for the rules you set to DJs.",
    },
    check: {
      title: "Test before you save",
      body: "Pick a role here to see what a member with it can and cannot do, so you can check your rules before you save them.",
    },
  },
  settings: {
    nav: {
      title: "Settings come in sections",
      body: "Use this list to jump to a section, such as Playback, Voice or Channels.",
    },
    chips: {
      title: "Settings come in sections",
      body: "Use these buttons to jump to a section, such as Playback, Voice or Channels.",
    },
    field: {
      title: "Every setting is explained",
      body: "Each setting has a short note under its name, and when you change one, a Save button appears for that section.",
    },
    stages: {
      title: "A home channel for each bot",
      body: "Pick a home voice channel for each bot here, and that bot is the one that plays in it.",
    },
  },
  activity: {
    period: {
      title: "Pick a time range",
      body: "Switch between the last 7 and 30 days, and the totals, charts and rankings follow.",
    },
    daily: {
      title: "Plays per day",
      body: "Each bar is one day of music, split into colours by which bot played the songs.",
    },
    top: {
      title: "Top tracks",
      body: "These are the songs played most in this period, and the next list shows who asked for the most songs.",
    },
    logs: {
      title: "Who played what",
      body: "Recently played lists every song as it happened, and Dashboard changes shows who changed a setting on this website.",
    },
  },
} as const satisfies Record<string, Record<string, TourCopy>>;
