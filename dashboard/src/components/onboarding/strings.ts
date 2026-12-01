/**
 * Every word the quick-setup wizard shows, in English, in one place so it can
 * move into messages/en.json when the dashboard i18n branch merges (the same
 * approach as the site assistant's strings). Keys follow shared/quickSetup.ts:
 * `SummaryKey` lines and `SetupWarning`s have a label each (strings.test.ts).
 * The getting-started checklist, the "Set up" entry points, the settings help
 * and the empty states that point at a next action are at the end.
 */
import type { PresetId, SetupWarning, SummaryKey } from "../../../../shared/quickSetup";
import { LANGUAGES, normLanguage } from "../fest/settings/model";
import type { ChecklistStepId } from "./checklist";
import type { WalkStep } from "./wizardState";

// ------------------------------------------------------------ presets

export const PRESET_COPY: Record<PresetId, { name: string; blurb: string; recommendedWhy: string }> = {
  friends: {
    name: "Friends",
    blurb: "Everyone can do everything. Best for friend groups and small servers.",
    recommendedWhy: "Recommended here: open to everyone, so nobody gets locked out.",
  },
  community: {
    name: "Community",
    blurb: "Everyone adds songs and votes to skip. DJs control the volume, the queue and stopping.",
    recommendedWhy: "Recommended here: a bigger server that already has a DJ role.",
  },
  djs: {
    name: "DJs only",
    blurb: "Only DJs pick and control the music. Everyone can still see the lyrics.",
    recommendedWhy: "Recommended here.",
  },
};

// ------------------------------------------------------ summary lines

/** What members can do under a preset: one line per `describePreset` key. */
export const SUMMARY_LINES: Record<SummaryKey, string> = {
  "play.everyone": "Everyone can add songs and pause or resume them.",
  "play.dj": "Only DJs can add songs and pause or resume them.",
  "skip.everyone": "Anyone can skip a song.",
  "skip.vote": "Members vote to skip: half the listeners must agree. DJs skip right away.",
  "skip.dj": "Only DJs can skip songs.",
  "control.everyone": "Anyone can change the volume, the queue and effects, or stop the music.",
  "control.dj": "Only DJs can change the volume, the queue and effects, or stop the music.",
  requesterOwn: "Whoever added a song can always skip it.",
  "autoplay.on": "When the queue runs out, Bypass keeps playing similar songs.",
  "autoplay.off": "When the queue runs out, the music stops.",
  "duplicates.blocked": "A song that is already queued can't be added again.",
  "songLimit.10min": "Songs longer than 10 minutes can't be added.",
  aloneIsDj: "Anyone alone with Bypass in a voice channel counts as a DJ.",
};

// ----------------------------------------------------------- warnings

/** Summary cautions. They never block Apply. `actions` = [go to the DJ role step, switch to Friends]. */
export const WARNINGS: Record<SetupWarning, { text: string; actions: [string, string] }> = {
  no_dj_role: {
    text: "No DJ role: only admins (and anyone alone with Bypass) will control volume, the queue and stopping.",
    actions: ["Pick a DJ role", "Use Friends instead"],
  },
  empty_role: {
    text: "Nobody has this role yet — until someone does, only admins (and anyone alone with Bypass) can control the music.",
    actions: ["Pick another role", "Use Friends instead"],
  },
  role_count_unknown: {
    text: "Make sure someone has this role, or only admins will control the music.",
    actions: ["Pick another role", "Use Friends instead"],
  },
};

// -------------------------------------------------------------- steps

export const STEP_LABELS: Record<WalkStep, string> = {
  preset: "Setup",
  role: "DJs",
  language: "Language",
  channel: "Channel",
  summary: "Review",
};

// ------------------------------------------------- settings in the diff

/** Names of the settings an apply can change (keys of `diffForSummary`). */
export const CHANGE_LABELS: Record<string, string> = {
  autoplay: "Autoplay when the queue runs out",
  preventDuplicates: "Block duplicate songs",
  maxQueueSize: "Queue limit",
  maxSongDuration: "Longest song",
  defaultVolume: "Starting volume",
  autoLeaveEmpty: "Leave an empty voice channel",
  autoLeaveTimeout: "Wait before leaving",
  language: "Language",
  allowedTextChannels: "Channels for commands",
};

/** Lookups `formatValue` needs: a channel's display name (null when unknown) and a language's label. */
export interface ValueNames {
  channel: (id: string) => string | null;
  language: (code: string) => string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function seconds(sec: number): string {
  if (sec < 60) return plural(sec, "second", "seconds");
  if (sec === 3600) return "1 hour";
  return plural(Math.round(sec / 60), "minute", "minutes");
}

/** A setting's value in plain words ("On", "10 minutes", "#music"). Absent values read "Default". */
export function formatValue(key: string, value: unknown, names: ValueNames): string {
  if (value === null || value === undefined) return "Default";
  if (typeof value === "boolean") return value ? "On" : "Off";
  switch (key) {
    case "maxQueueSize":
      return plural(Number(value), "song", "songs");
    case "maxSongDuration":
      return Number(value) === 0 ? "No limit" : seconds(Number(value));
    case "defaultVolume":
      return `${Number(value)}%`;
    case "autoLeaveTimeout":
      return seconds(Number(value));
    case "language":
      return names.language(String(value));
    case "allowedTextChannels": {
      const ids = Array.isArray(value) ? value.map(String) : [];
      if (!ids.length) return "Any channel";
      const known = ids.map(names.channel).filter((name): name is string => Boolean(name));
      const unknown = ids.length - known.length;
      if (!known.length) return plural(unknown, "channel", "channels");
      return unknown ? `${known.join(", ")} + ${unknown} more` : known.join(", ");
    }
    default:
      return String(value);
  }
}

/** A language code as shown in the wizard; `auto` gets the agreed label. */
export function languageName(code: string): string {
  if (code === "auto") return S.language.auto;
  const lang = LANGUAGES.find((l) => l.code === normLanguage(code));
  if (!lang) return code;
  return lang.native === lang.english ? lang.native : `${lang.native} · ${lang.english}`;
}

/** A text channel as shown in the wizard. */
export function channelLabel(name: string, parentName?: string | null): string {
  return parentName ? `#${name} · ${parentName}` : `#${name}`;
}

/** "29 Nov 2026" in the viewer's own locale. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// ---------------------------------------------------------- the rest

export const S = {
  page: {
    title: "Quick setup",
    intro: (guild: string) => `${guild} · About a minute. Nothing changes until you press Apply.`,
  },
  progress: {
    label: "Setup progress",
    step: (n: number, total: number, name: string) => `Step ${n} of ${total}: ${name}`,
    done: "done",
  },
  recap: {
    title: "Your choices",
    preset: "Setup",
    role: "DJ role",
    language: "Language",
    channel: "Channels for commands",
    nothingSaved: "Nothing is saved until you press Apply.",
  },
  nav: {
    back: "Back",
    next: "Next",
    review: "Review changes",
    backToSummary: "Back to the summary",
  },
  loading: "Loading quick setup",
  loadError: {
    title: "Quick setup didn't load",
    body: (reason: string) => `${reason}. Nothing was changed. Try again in a moment.`,
    retry: "Try again",
  },
  readOnly: {
    title: "Ask a server admin to run quick setup",
    body: "Setting up how Bypass works here needs Manage Server, the server's admin role, or a role allowed under Permissions → Settings.",
    permissions: "See who can",
    play: "You can still play music: type /play in Discord.",
    player: "Open the Player",
  },
  preset: {
    heading: "How should Bypass work here?",
    hint: "Pick the closest match. You can fine-tune everything later in Settings and Permissions.",
    group: "Setup style",
    recommended: "Recommended",
    quickTitle: "In a hurry?",
    quickBody: (preset: string) => `Use the recommended ${preset} setup. You'll see exactly what changes before anything is saved.`,
    quickButton: "Use recommended and finish",
  },
  role: {
    heading: "Who are your DJs?",
    hint: "DJs control the volume, skipping, the queue and stopping. Pick the role your DJs have.",
    chosenLabel: "DJ role",
    none: "No new DJ role",
    noneHint: "Admins, and anyone alone with Bypass, still control the music.",
    pick: "Pick a role",
    change: "Pick another role",
    clear: "No new DJ role",
    alreadyDj: "Already a DJ role",
    keeps: (names: string) => `These stay DJ roles: ${names}.`,
    members: (n: number) => plural(n, "member", "members"),
    nobody: "Nobody has it",
    noRoles: "Bypass couldn't list this server's roles. You can continue and pick DJ roles later on the Permissions page.",
    deleted: "Deleted role",
  },
  language: {
    heading: "Which language should Bypass reply in?",
    hint: "Bypass's messages in Discord use this language.",
    label: "Language",
    auto: "Each member's own Discord language (recommended)",
    autoHint: "Everyone sees replies in the language their Discord app is set to.",
    fixed: "One language for everyone",
    currentTag: "Current setting",
    fixedHint: "Everyone sees replies in this language, whatever their Discord is set to.",
    current: (label: string) => `${label} (current)`,
  },
  channel: {
    heading: "Where can members use Bypass?",
    hint: "Commands typed anywhere else are refused. People with Manage Server are never limited.",
    group: "Channels for commands",
    keep: "Keep as is",
    keepNow: (desc: string) => `Right now: ${desc}.`,
    any: "Any channel",
    anyHint: "Members can use Bypass in every text channel.",
    one: "Only one channel",
    oneHint: "Commands work only in the channel you pick.",
    oneLabel: "Channel",
    noChannels: "Bypass can't post in any text channel yet, so a single channel isn't offered. Give it View Channel and Send Messages in one, then come back.",
  },
  summary: {
    heading: "Here's what changes",
    hint: "Check it over. Nothing is saved until you press Apply.",
    members: "What members can do",
    warnings: "Before you apply",
    changes: "Settings that change",
    from: "from",
    to: "to",
    djRoles: "DJ roles",
    djRoleAdded: (name: string) => `@${name} becomes a DJ role. Existing DJ roles stay.`,
    djRoleCap: (name: string) => `@${name} can't be added: this server already has 25 DJ roles.`,
    noChanges: "No other settings change.",
    noop: "These are already your settings: applying changes nothing.",
    previewUnavailable: "The current values aren't available here, so this lists what will be set.",
    apply: "Apply setup",
    undoNote: "You can undo this for 7 days.",
    retry: "Retry",
    failed: "Setup wasn't applied. Nothing was changed.",
    generic: "Something went wrong on our side",
  },
  done: {
    heading: "You're set up",
    applied: (preset: string, guild: string) => `${guild} now uses the ${preset} setup.`,
    noop: "Nothing needed changing: these were already your settings.",
    roleAdded: (name: string) => `@${name} is a DJ role.`,
    roleSkipped: (name: string) => `@${name} wasn't added as a DJ role: this server already has 25. Manage them on Permissions.`,
    firstSong: "Play your first song: type /play in Discord",
    copy: "Copy /play",
    copied: "Copied",
    copyFailed: "Couldn't copy. Type /play in Discord yourself.",
    player: "Open the Player",
    settings: "Fine-tune in Settings",
    undo: "Undo setup",
  },
  undo: {
    offerTitle: "Undo last setup",
    offer: (preset: string, date: string) => `The ${preset} setup from ${date} can still be undone.`,
    until: (date: string) => `Until ${date}.`,
    confirmTitle: "Undo this setup?",
    confirmBody: "Settings and permissions go back to how they were before it.",
    editedSince: (date: string) => `This also reverts changes made after ${date}.`,
    confirm: "Undo setup",
    cancel: "Keep it",
    undone: "Setup undone. Everything is back to how it was before.",
    undoneHeading: "Setup undone",
    undoneStale: "Everything is back to how it was before, but the page couldn't load the new values yet, so nothing can be picked until it does.",
    refused: {
      none: "There's no setup to undo anymore.",
      expired: "This setup can no longer be undone: more than 7 days have passed.",
    } as Record<string, string>,
    failed: "Undo didn't go through. Nothing was changed.",
  },
} as const;

// ------------------------------------------- checklist and entry points

/** The getting-started card on the Fleet page: a label, one line on what it means, and the button that does it. */
export const CHECKLIST_STEPS: Record<ChecklistStepId, { label: string; detail: string; action?: string }> = {
  added: { label: "Bypass added", detail: "It's in this server and ready to play." },
  setup: {
    label: "Quick setup",
    detail: "Pick who controls the music. About a minute.",
    action: "Start quick setup",
  },
  firstSong: {
    label: "Play your first song",
    detail: "Join a voice channel, then type /play in Discord.",
    action: "Copy /play",
  },
  tour: { label: "Take the tour", detail: "A quick walk through this page.", action: "Start the tour" },
  fleet: {
    label: "Add more Bypass bots",
    detail: "Each plays in another voice channel.",
    action: "Add a bot",
  },
};

export const CHECKLIST = {
  title: "Getting started",
  /** "1 of 4 done": the numbers are set in clock type, so the words come apart. */
  progress: (done: number, total: number) => `${done} of ${total} done`,
  progressOf: "of",
  progressDone: "done",
  optional: "Optional",
  stepDone: "Done",
  copied: "Copied",
  copyFailed: "Couldn't copy. Type /play in Discord.",
  hide: "Hide",
  hideLabel: "Hide the getting-started checklist for this server",
  /** For members who can't change settings: one line instead of the card. */
  memberHint: "Type /play in Discord to start.",
  memberHintHide: "Hide this hint",
} as const;

/** The "Set up" badge on a server row in /servers, and the slim banner on Settings while a server isn't set up. */
export const ENTRY = {
  badge: "Set up",
  badgeLabel: (guild: string) => `Set up Bypass in ${guild}`,
  bannerTitle: "This server isn't set up yet.",
  bannerBody: "Quick setup picks the settings and permissions for you in about a minute.",
  bannerAction: "Start quick setup",
  bannerHide: "Hide this for this server",
} as const;

// ----------------------------------------------------- settings help

export const SETTINGS_HELP = {
  recommended: (value: string) => `Recommended: ${value}`,
  reset: "Reset to recommended",
  resetDone: "Already on the recommended values",
  /** Stages › one bot's home channel. */
  homeChannel: "Members playing from this voice channel get this bot first, when it's free.",
} as const;

const PERCENT_KEYS = new Set(["defaultVolume", "maxVolume", "voteSkipPercentage"]);

/** A recommended value as the settings page prints it ("70%", "10 minutes", "On", "Automatic"). */
export function recommendedLabel(key: string, value: unknown): string {
  if (PERCENT_KEYS.has(key)) return `${Number(value)}%`;
  if (key === "language") return value === "auto" ? "Automatic" : languageName(String(value));
  return formatValue(key, value, { channel: () => null, language: languageName });
}

// ------------------------------------------------------ empty states

export const EMPTY = {
  /** Player, a stage with nothing playing. */
  playerIdle: "Type /play <song> in Discord or press Add song.",
  playerAdd: "Add song",
  /** Recently played, before anything was played in the server. */
  recentNone: "No songs played in this server yet. Type /play <song> in Discord and it shows up here.",
  /** Activity › Recently played, before anything was played. */
  activityRecentNone: "Nothing has played here yet. Type /play <song> in Discord to start.",
  /** Activity › Dashboard changes, before anything was changed from the dashboard. */
  changeLogNone: "No changes from the dashboard yet. Change a setting or a permission and it shows up here.",
} as const;
