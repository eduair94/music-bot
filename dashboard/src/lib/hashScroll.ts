/**
 * Land on the `#hash` target after the page has settled.
 *
 * Home sections below the hero use `content-visibility: auto` (the
 * `below-fold` utility): until they render, each one counts as a 900 px
 * placeholder. The browser's own jump to `/#pricing` is computed from those
 * placeholders and ends up a section or two off once the real heights are
 * known. This re-aligns on the target until its position stops moving.
 * Returns a cancel function.
 */
export function settleHashScroll(): () => void {
  const id = decodeURIComponent(window.location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (!target) return () => {};
  let frame = 0;
  let last = Number.NaN;
  let stable = 0;
  const step = () => {
    target.scrollIntoView({ behavior: "instant", block: "start" });
    const top = target.getBoundingClientRect().top;
    stable = Math.abs(top - last) < 1 ? stable + 1 : 0;
    last = top;
    // Stop once it holds still for a few frames, or after ~1 s regardless.
    if (stable < 3 && ++frame < 60) raf = requestAnimationFrame(step);
  };
  let raf = requestAnimationFrame(step);
  // A scroll the visitor starts themselves wins.
  const stop = () => cancelAnimationFrame(raf);
  window.addEventListener("wheel", stop, { once: true, passive: true });
  window.addEventListener("touchstart", stop, { once: true, passive: true });
  return () => {
    stop();
    window.removeEventListener("wheel", stop);
    window.removeEventListener("touchstart", stop);
  };
}
