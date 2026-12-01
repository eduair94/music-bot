/**
 * Window event that opens the assistant panel from anywhere (the guided
 * tours' last step): `window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT))`.
 * AssistantBubble listens for it and mounts the bubble first if it has not yet.
 *
 * Its own module, re-exported by widget.ts: the bubble sits in the root layout
 * of every page (the landing included), and importing widget.ts there would
 * ship all of widget.ts with it, since the chat chunks share that module.
 */
export const ASSISTANT_OPEN_EVENT = "bypass:assistant-open";
