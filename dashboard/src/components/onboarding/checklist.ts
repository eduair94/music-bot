/**
 * The getting-started checklist on a server's Fleet page, kept apart from
 * React so it can be tested: which steps show, which are done, and whether
 * this browser hid the card for this server.
 *
 * Hidden state lives in localStorage `bypass_checklist_hidden_v1` as
 * `{ "<guildId>": "hidden" }`. The Settings page's "not set up yet" banner
 * keeps its own entry (`"<guildId>:settings"`), so hiding one never hides the
 * other. When storage is missing or throws, the card shows and a hide lasts
 * for that visit only.
 */

export type ChecklistStepId = "added" | "setup" | "firstSong" | "tour" | "fleet";

export interface ChecklistStep {
  id: ChecklistStepId;
  done: boolean;
  /** Shown, but never keeps the card up once the others are done. */
  optional: boolean;
}

export interface ChecklistInput {
  /** From GET /setup (computed on the server). */
  setUp: boolean;
  /** The server's `totalSongsPlayed`. */
  songsPlayed: number;
  /** This browser finished or dismissed the Fleet tour. */
  tourDone: boolean;
  /** Free Bypass bots this member can add to the server right now. */
  hasFleetInvites: boolean;
  /** The member passes the `settings` group (from GET /setup). */
  canApply: boolean;
}

/**
 * The steps, in order. Empty for members who cannot apply setup: they get a
 * one-line `/play` hint instead of the card.
 */
export function checklistSteps(input: ChecklistInput): ChecklistStep[] {
  if (!input.canApply) return [];
  const steps: ChecklistStep[] = [
    { id: "added", done: true, optional: false },
    { id: "setup", done: input.setUp, optional: false },
    { id: "firstSong", done: input.songsPlayed > 0, optional: false },
    { id: "tour", done: input.tourDone, optional: false },
  ];
  // Only offered while a bot can be added; once every free bot is in, the step goes away.
  if (input.hasFleetInvites) steps.push({ id: "fleet", done: false, optional: true });
  return steps;
}

/** Every step that counts is done: the card hides itself. */
export function checklistComplete(steps: ChecklistStep[]): boolean {
  return steps.length > 0 && steps.every((step) => step.done || step.optional);
}

// ------------------------------------------------------------ hidden

export const CHECKLIST_HIDDEN_KEY = "bypass_checklist_hidden_v1";

export type ChecklistStorage = Pick<Storage, "getItem" | "setItem">;

/** Which prompt: the Fleet checklist card, or the Settings page banner. */
export type ChecklistSurface = "checklist" | "settings";

const entry = (guildId: string, surface: ChecklistSurface) => (surface === "settings" ? `${guildId}:settings` : guildId);

function parse(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((pair): pair is [string, string] => pair[1] === "hidden"));
  } catch {
    return {};
  }
}

/** Whether this browser hid the prompt for this server. False when storage is unavailable or unreadable. */
export function isChecklistHidden(guildId: string, storage: ChecklistStorage | null, surface: ChecklistSurface = "checklist"): boolean {
  if (!storage) return false;
  try {
    return parse(storage.getItem(CHECKLIST_HIDDEN_KEY))[entry(guildId, surface)] === "hidden";
  } catch {
    return false;
  }
}

/** Remembers the hide for this server. False when it could not be saved (the caller hides it for this visit only). */
export function hideChecklist(guildId: string, storage: ChecklistStorage | null, surface: ChecklistSurface = "checklist"): boolean {
  if (!storage) return false;
  try {
    const hidden = parse(storage.getItem(CHECKLIST_HIDDEN_KEY));
    hidden[entry(guildId, surface)] = "hidden";
    storage.setItem(CHECKLIST_HIDDEN_KEY, JSON.stringify(hidden));
    return true;
  } catch {
    return false;
  }
}
