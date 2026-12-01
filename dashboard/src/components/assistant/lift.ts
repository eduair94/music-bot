"use client";

/**
 * Bars pinned to the bottom of the screen (the permissions SaveBar, the NPS
 * card on phones) would sit under the assistant bubble, which is drawn above
 * them. Each one calls `useAssistantLift` while it shows; the bubble and the
 * floating panel rise by `--assistant-lift` (set on <html>, see globals.css)
 * so their buttons stay reachable. `data-assistant-lift` on <html> counts the
 * bars that are up.
 */

import { useEffect, type RefObject } from "react";

/** A bar's place on screen: its horizontal extent, its height, and its gap to the bottom edge. */
export interface LiftBox {
  left: number;
  right: number;
  height: number;
  bottom: number;
}

/** Used for a bar that passes no element to measure (about the SaveBar's height). */
export const DEFAULT_LIFT = 72;

/** The assistant's column at the right edge: the floating panel's 400px plus its 16px gutter. */
export const ZONE_WIDTH = 416;

/**
 * How far the bubble must rise, in px: the highest top edge, measured from the
 * bottom of the viewport, of any bar that reaches into the assistant's column.
 * `null` stands for a bar with nothing to measure.
 */
export function liftFor(boxes: (LiftBox | null)[], viewportWidth: number): number {
  const zoneLeft = viewportWidth - Math.min(viewportWidth, ZONE_WIDTH);
  let lift = 0;
  for (const box of boxes) {
    let need = DEFAULT_LIFT;
    if (box) need = box.right > zoneLeft && box.left < viewportWidth ? box.bottom + box.height : 0;
    if (need > lift) lift = need;
  }
  return Math.ceil(lift);
}

const sources = new Map<symbol, RefObject<HTMLElement | null> | undefined>();
let frame = 0;

function measure(el: HTMLElement): LiftBox {
  // Horizontal extent from the box on screen; height and bottom from layout, so a bar
  // still sliding in (translateY) is measured where it will settle.
  const rect = el.getBoundingClientRect();
  const bottom = Number.parseFloat(getComputedStyle(el).bottom);
  return { left: rect.left, right: rect.right, height: el.offsetHeight, bottom: Number.isFinite(bottom) ? Math.max(0, bottom) : 0 };
}

function apply(): void {
  frame = 0;
  const root = document.documentElement;
  if (sources.size === 0) {
    delete root.dataset.assistantLift;
    root.style.removeProperty("--assistant-lift");
    return;
  }
  const boxes = [...sources.values()].map((ref) => (ref?.current ? measure(ref.current) : null));
  root.dataset.assistantLift = String(sources.size);
  root.style.setProperty("--assistant-lift", `${liftFor(boxes, window.innerWidth)}px`);
}

function schedule(): void {
  if (!frame) frame = requestAnimationFrame(apply);
}

/**
 * Raises the assistant above this bar while `active`. Pass the bar's element
 * so its real height counts (and is re-measured when it changes); without one
 * the lift is `DEFAULT_LIFT`.
 */
export function useAssistantLift(active: boolean, target?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!active) return;
    const key = Symbol("assistant-lift");
    sources.set(key, target);
    const el = target?.current ?? null;
    const observer = el && typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (el) observer?.observe(el);
    if (sources.size === 1) window.addEventListener("resize", schedule);
    schedule();
    return () => {
      sources.delete(key);
      observer?.disconnect();
      if (sources.size === 0) window.removeEventListener("resize", schedule);
      schedule();
    };
  }, [active, target]);
}
