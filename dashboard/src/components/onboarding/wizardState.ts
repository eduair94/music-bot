/**
 * Quick-setup wizard state: which step is showing, what has been chosen, and
 * the way back. Pure (no React), so the flow is unit-tested on its own.
 *
 * Flow: preset → role (only for presets that use DJs) → language → channel →
 * summary → done. Nothing is saved until Apply on the summary; this reducer
 * only tracks choices. Spec: docs/superpowers/specs/2026-11-29-onboarding-quick-setup-design.md §3–4.
 */
import type { PresetId, QuickSetupInput, TextChannelChoice } from "../../../../shared/quickSetup";

export type WizardStep = "preset" | "role" | "language" | "channel" | "summary" | "done";

/** A step that is part of the walk (everything but the done screen). */
export type WalkStep = Exclude<WizardStep, "done">;

export interface WizardChoice {
  preset: PresetId;
  /** A role to add as DJ role; null adds none (existing DJ roles always stay). */
  djRoleId: string | null;
  language: string;
  textChannel: TextChannelChoice;
}

/** What the wizard starts from: the server's recommendation and current values. */
export interface WizardContext {
  recommendedPreset: PresetId;
  currentLanguage: string;
  /** The server's first DJ role, preselected on the role step; null when it has none. */
  currentDjRoleId: string | null;
}

export interface WizardState {
  step: WizardStep;
  choice: WizardChoice;
  /** Steps walked through to get here, oldest first; Back returns to the last one. */
  history: WalkStep[];
  /** Set while a step is open as an edit from the summary: Next and Back return there. */
  returnTo: "summary" | null;
  ctx: WizardContext;
}

export type WizardAction =
  | { type: "setPreset"; preset: PresetId }
  | { type: "setRole"; roleId: string | null }
  | { type: "setLanguage"; language: string }
  | { type: "setTextChannel"; textChannel: TextChannelChoice }
  | { type: "next" }
  | { type: "back" }
  /** "Use recommended and finish": straight to the summary with the safe defaults. */
  | { type: "useRecommended" }
  /** Open one step from the summary (e.g. "Pick a DJ role"); Next or Back comes back. */
  | { type: "edit"; step: Exclude<WalkStep, "summary"> }
  /** "Use Friends instead" on a summary warning: switch preset, stay on the summary. */
  | { type: "useFriends" }
  | { type: "applied" }
  /** Begin again on the preset step; `ctx` refreshes the recommendation and current values. */
  | { type: "restart"; ctx?: WizardContext };

/** Whether a preset puts any action behind the DJ role (so the role step is asked). */
export function usesDjRole(preset: PresetId): boolean {
  return preset !== "friends";
}

/** The walk for a preset, in order. Friends skips the DJ role step. */
export function stepsFor(preset: PresetId): WalkStep[] {
  return usesDjRole(preset) ? ["preset", "role", "language", "channel", "summary"] : ["preset", "language", "channel", "summary"];
}

export function initWizard(ctx: WizardContext): WizardState {
  return {
    step: "preset",
    choice: { preset: ctx.recommendedPreset, djRoleId: ctx.currentDjRoleId, language: ctx.currentLanguage, textChannel: "keep" },
    history: [],
    returnTo: null,
    ctx,
  };
}

/** Back target: the last walked step that still belongs to the current preset's walk. */
function popHistory(state: WizardState): WizardState {
  const walk = stepsFor(state.choice.preset);
  const history = [...state.history];
  while (history.length) {
    const prev = history.pop()!;
    if (walk.includes(prev)) return { ...state, step: prev, history };
  }
  return state;
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "setPreset":
      return { ...state, choice: { ...state.choice, preset: action.preset } };
    case "setRole":
      return { ...state, choice: { ...state.choice, djRoleId: action.roleId } };
    case "setLanguage":
      return { ...state, choice: { ...state.choice, language: action.language } };
    case "setTextChannel":
      return { ...state, choice: { ...state.choice, textChannel: action.textChannel } };

    case "next": {
      if (state.step === "summary" || state.step === "done") return state;
      if (state.returnTo === "summary") return { ...state, step: "summary", returnTo: null };
      const walk = stepsFor(state.choice.preset);
      const at = walk.indexOf(state.step);
      const next = walk[at + 1];
      if (!next) return state;
      return { ...state, step: next, history: [...state.history, state.step] };
    }

    case "back": {
      if (state.step === "done") return state;
      if (state.returnTo === "summary") return { ...state, step: "summary", returnTo: null };
      return popHistory(state);
    }

    case "useRecommended":
      return {
        ...state,
        step: "summary",
        history: [...state.history, state.step === "done" ? "preset" : state.step],
        returnTo: null,
        choice: { preset: state.ctx.recommendedPreset, djRoleId: null, language: state.ctx.currentLanguage, textChannel: "keep" },
      };

    case "edit":
      if (state.step !== "summary") return state;
      return { ...state, step: action.step, returnTo: "summary" };

    case "useFriends":
      return { ...state, choice: { ...state.choice, preset: "friends" } };

    case "applied":
      return { ...state, step: "done", history: [], returnTo: null };

    case "restart":
      return initWizard(action.ctx ?? state.ctx);
  }
}

/** The POST /setup body for the current choices. Friends never sends a DJ role: its role step was skipped. */
export function setupInput(state: WizardState): QuickSetupInput {
  const { preset, djRoleId, language, textChannel } = state.choice;
  return { preset, djRoleId: usesDjRole(preset) ? djRoleId : null, language, textChannel };
}

/** Position of the current step in the walk, for the progress indicator. */
export function progressOf(state: WizardState): { index: number; total: number } {
  const walk = stepsFor(state.choice.preset);
  const index = state.step === "done" ? walk.length - 1 : Math.max(0, walk.indexOf(state.step));
  return { index, total: walk.length };
}
