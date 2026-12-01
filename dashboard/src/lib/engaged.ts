/**
 * Run `callback` once, on the visitor's first scroll, pointer, touch or key
 * input, or `fallbackMs` after the window `load` event, whichever comes first.
 * For widgets that aren't needed to read the page (the assistant bubble), so
 * their chunks stay off the critical path while the page renders and hydrates.
 * The inline-script twin for third-party tags is `whenEngaged` in
 * lib/analytics/scripts.ts. Returns a cleanup function.
 */

const EVENTS = ["scroll", "pointerdown", "keydown", "touchstart", "mousemove", "wheel"] as const;

export function onEngaged(callback: () => void, fallbackMs = 8000): () => void {
  const opts: AddEventListenerOptions = { passive: true, capture: true };
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    EVENTS.forEach((e) => window.removeEventListener(e, go, opts));
    window.removeEventListener("load", arm);
    if (timer !== undefined) clearTimeout(timer);
  };
  function go() {
    if (done) return;
    done = true;
    cleanup();
    callback();
  }
  function arm() {
    timer = setTimeout(go, fallbackMs);
  }
  EVENTS.forEach((e) => window.addEventListener(e, go, opts));
  if (document.readyState === "complete") arm();
  else window.addEventListener("load", arm, { once: true });
  return cleanup;
}
