/**
 * First-party page-view beacon: one small POST to /api/public/visit when a
 * visitor leaves a page (or the tab is hidden for the first time), carrying
 * how long the page was visible, whether they touched it and how far they
 * scrolled. No cookies, no identifiers; the server only keeps daily counters
 * per page (see lib/visit-record.ts).
 *
 * Why it exists next to GA4: gtag.js loads only on the first interaction (or
 * 8 s after load) to keep it off the critical path, so a visitor who leaves
 * the landing quickly is invisible to GA and Clarity. Those quick exits are
 * exactly what the incremental-improvement loop needs to count.
 */

import { stripLocale } from "./config";

/** What the beacon sends; short keys keep it under the sendBeacon limits with room to spare. */
export interface VisitPayload {
  /** Page path without the language prefix. */
  p: string;
  /** Language segment of the URL ("en" when there is none). */
  l: string;
  /** Host of an external referrer on the first page of the visit, else "". */
  r: string;
  /** Seconds the page was visible. */
  d: number;
  /** 1 when the visitor scrolled, clicked, tapped or typed. */
  e: 0 | 1;
  /** Deepest scroll, percent of the page (0-100). */
  s: number;
  /** 1 on a phone-sized viewport (< 768 px wide). */
  m: 0 | 1;
}

export const VISIT_ENDPOINT = "/api/public/visit";

/** The payload for a finished page view; pure, so the server and tests share its rules. */
export function buildVisit(input: {
  pathname: string;
  referrer: string;
  origin: string;
  visibleMs: number;
  engaged: boolean;
  maxScroll: number;
  width: number;
  firstPage: boolean;
}): VisitPayload {
  const page = stripLocale(input.pathname);
  const locale = page === input.pathname ? "en" : input.pathname.split("/")[1];
  let r = "";
  if (input.firstPage && input.referrer) {
    try {
      const ref = new URL(input.referrer);
      if (ref.origin !== input.origin) r = ref.hostname.replace(/^www\./, "").slice(0, 60);
    } catch {
      /* not a URL */
    }
  }
  return {
    p: page.slice(0, 80),
    l: locale,
    r,
    d: Math.max(0, Math.min(3600, Math.round(input.visibleMs / 1000))),
    e: input.engaged ? 1 : 0,
    s: Math.max(0, Math.min(100, Math.round(input.maxScroll))),
    m: input.width < 768 ? 1 : 0,
  };
}

/* Validation shared with the route (pure, so the unit tests can reach it). */
const PATH = /^\/[a-z0-9\-_/]*$/i;
const HOST = /^[a-z0-9.-]{1,60}$/i;
const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;

/**
 * Collapse open-ended paths so the hash stays small: "/commands/play" →
 * "/commands/*", any other deep path keeps its first two segments.
 */
export function pageBucket(path: string): string {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return "/";
  if (parts[0] === "commands" && parts.length > 1) return "/commands/*";
  return `/${parts.slice(0, 2).join("/")}`;
}

/** The payload if it is well formed, else null. */
export function parseVisit(raw: unknown): VisitPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const num = (x: unknown, max: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= max ? Math.round(x) : null);
  const p = typeof v.p === "string" && v.p.length <= 80 && PATH.test(v.p) ? v.p : null;
  const l = typeof v.l === "string" && LOCALE.test(v.l) ? v.l : null;
  const r = typeof v.r === "string" && (v.r === "" || HOST.test(v.r)) ? v.r.toLowerCase() : null;
  const d = num(v.d, 3600);
  const s = num(v.s, 100);
  if (p === null || l === null || r === null || d === null || s === null) return null;
  return { p, l, r, d, s, e: v.e === 1 ? 1 : 0, m: v.m === 1 ? 1 : 0 };
}

/** Owner browsers and automation never report (same rule as GA's internal traffic). */
function isInternalBrowser(): boolean {
  try {
    if (localStorage.getItem("bp_internal") === "1") return true;
    return navigator.webdriver === true || /HeadlessChrome|Chrome-Lighthouse/.test(navigator.userAgent);
  } catch {
    return false;
  }
}

/**
 * Start measuring the current page view; returns a function that sends it
 * (call on route change). Sends at most once per page view.
 */
export function watchVisit(pathname: string, firstPage: boolean): () => void {
  if (typeof window === "undefined" || isInternalBrowser()) return () => {};
  let visibleSince: number | null = document.visibilityState === "visible" ? performance.now() : null;
  let visibleMs = 0;
  let engaged = false;
  let maxScroll = 0;
  let sent = false;

  const scrollPct = () => {
    const doc = document.documentElement;
    const room = doc.scrollHeight - window.innerHeight;
    return room <= 0 ? 100 : ((window.scrollY + 0) / room) * 100;
  };
  const onScroll = () => {
    maxScroll = Math.max(maxScroll, scrollPct());
    if (window.scrollY > 40) engaged = true;
  };
  const onInput = () => {
    engaged = true;
  };
  const send = () => {
    if (sent) return;
    sent = true;
    if (visibleSince !== null) visibleMs += performance.now() - visibleSince;
    const body = JSON.stringify(
      buildVisit({
        pathname,
        referrer: document.referrer,
        origin: location.origin,
        visibleMs,
        engaged,
        maxScroll,
        width: window.innerWidth,
        firstPage,
      })
    );
    try {
      // text/plain keeps it a simple request (no CORS preflight); the route parses it.
      if (!navigator.sendBeacon?.(VISIT_ENDPOINT, new Blob([body], { type: "text/plain" }))) {
        void fetch(VISIT_ENDPOINT, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } });
      }
    } catch {
      /* best effort */
    }
    cleanup();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      visibleSince = performance.now();
    } else {
      if (visibleSince !== null) visibleMs += performance.now() - visibleSince;
      visibleSince = null;
      // Mobile browsers may never fire pagehide; the first hide is the safest last moment.
      send();
    }
  };
  const opts = { passive: true, capture: true } as const;
  const cleanup = () => {
    window.removeEventListener("scroll", onScroll, opts);
    window.removeEventListener("pointerdown", onInput, opts);
    window.removeEventListener("keydown", onInput, opts);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", send);
  };
  window.addEventListener("scroll", onScroll, opts);
  window.addEventListener("pointerdown", onInput, opts);
  window.addEventListener("keydown", onInput, opts);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", send);
  return send;
}
