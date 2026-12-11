/**
 * Browser event tracking for GA4 + Microsoft Clarity.
 *
 * One call fans out to both tools; every call is a no-op until the loader
 * (components/analytics/Analytics.tsx) has put `gtag`/`clarity` on window,
 * and on the server. Event names and params are the tracking plan in
 * docs/growth/TRACKING_PLAN.md: lowercase snake_case, no PII in params
 * (no usernames, emails or raw Discord ids).
 */

export type TrackEvent =
  /** Click on any "Add to Discord" link (`/invite`). Key event. */
  | "add_bot_click"
  /** Click on a support-server link (`/support`, discord.gg). */
  | "support_click"
  /** Click on Patreon / Premium. */
  | "premium_click"
  /** Click on a bot-list vote/review link. */
  | "vote_click"
  /** Click on "Log in with Discord". */
  | "login_start"
  /** Outbound click to GitHub. */
  | "github_click"
  /** Feedback dialog opened / sent. */
  | "feedback_open"
  | "feedback_submit"
  /** NPS survey shown / answered / dismissed; review prompt clicked. */
  | "nps_shown"
  | "nps_submit"
  | "nps_dismiss"
  | "review_prompt_click"
  /** Consent banner choice (EEA/UK/CH only). */
  | "consent_choice"
  /** Copy-to-clipboard of a command chip, `{command}` (e.g. "/play"). */
  | "command_copy"
  /**
   * Click on a link to another page of this site that no event above covers,
   * `{to}` = the target path without its language prefix or query (e.g.
   * "/commands", "/#pricing"). Shows which pages visitors walk to before adding.
   */
  | "nav_click"
  /** A section of a public page scrolled into view, once per page view, `{section}` = its id. */
  | "section_view"
  /** An FAQ answer opened, `{question}` = its id from data/faq.ts. */
  | "faq_open"
  /** Language picked in the switcher, `{from, to}` locale codes. */
  | "language_switch"
  /** Commands page search used, `{length, results}` (never the text), once per pause in typing. */
  | "command_search"
  /** Core Web Vitals of the page, `{metric, value, rating}`; CLS is sent x1000 so it stays an integer. */
  | "web_vitals"
  /** Dashboard: a server's control room opened, a player control used. */
  | "server_open"
  | "player_control"
  /**
   * Site assistant (components/assistant): panel opened, message sent (never its
   * text), tool result `{tool, ok}`, page opened by the assistant `{path}`,
   * Confirm card answered `{result: "confirmed" | "cancelled"}`.
   */
  | "assistant_open"
  | "assistant_message_sent"
  | "assistant_action"
  | "assistant_navigate"
  | "assistant_confirm"
  /**
   * Quick setup (components/onboarding), `{preset, surface}` and never an id:
   * wizard opened by a member who can apply it (`preset` = the recommended
   * one), setup applied (`preset` = the one applied), setup undone (`preset` =
   * the one undone). The web wizard sends `surface: "web"`.
   */
  | "setup_start"
  | "setup_apply"
  | "setup_undo"
  /**
   * Guided tours (components/onboarding/tours), `{page}` only (`servers`,
   * `fleet`, `player`, `permissions`, `settings`, `activity`): a tour started
   * (on its own on a first visit, or from the "?" button), finished ("Done" or
   * "Ask the assistant" on the last step), or ended early (Esc, close, "Skip
   * tour", a click outside, leaving the page).
   */
  | "tour_start"
  | "tour_complete"
  | "tour_skip"
  /**
   * Getting-started checklist on a server's Fleet page
   * (components/onboarding/GettingStarted), `{step}` only and never an id: a step's
   * button was pressed (`setup` opened quick setup, `firstSong` copied /play,
   * `tour` started the tour, `fleet` started adding a bot), or `hide` (the
   * card or the members' /play hint was hidden).
   */
  | "checklist_action";

export type TrackParams = Record<string, string | number | boolean | undefined>;

type Gtag = (...args: unknown[]) => void;
type Clarity = ((...args: unknown[]) => void) & { q?: unknown[] };

declare global {
  interface Window {
    gtag?: Gtag;
    clarity?: Clarity;
    dataLayer?: unknown[];
  }
}

function clean(params: TrackParams): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "") continue;
    out[k] = typeof v === "string" ? v.slice(0, 100) : v;
  }
  return out;
}

export function track(event: TrackEvent, params: TrackParams = {}): void {
  if (typeof window === "undefined") return;
  const p = clean(params);
  try {
    window.gtag?.("event", event, p);
  } catch {
    /* analytics must never break the page */
  }
  try {
    if (window.clarity) {
      window.clarity("event", event);
      // Clarity filters on tags, not event params: keep the useful dimension.
      if (typeof p.location === "string") window.clarity("set", `${event}_location`, p.location);
    }
  } catch {
    /* ignore */
  }
}

/** Clarity custom tag (filterable in recordings), e.g. setTag("page_group", "dashboard"). */
export function setTag(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.clarity?.("set", key, value);
  } catch {
    /* ignore */
  }
}
