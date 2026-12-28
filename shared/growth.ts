/**
 * Growth measurement shared by the bot and the dashboard: invite attribution,
 * UTM-tagged links, GA cookie parsing and the feedback record shape.
 *
 * How a server join gets its source:
 *   1. Every "Add to Discord" link goes through the site's `/invite?ref=<code>`.
 *      That route stores an InviteClick (ref, UTMs, GA client id from the `_ga`
 *      cookie) in the Redis list INVITE_CLICKS_KEY, then redirects to Discord.
 *   2. When the primary bot joins a guild it calls `pickAttribution` on the
 *      recent clicks: the newest click inside ATTRIBUTION_WINDOW_MS that no
 *      other join has claimed is the source. The time match is a guess: at
 *      our volume (a few joins a day) two people's clicks rarely overlap, but
 *      a program that fetches the link leaves a click too, and a join can take
 *      it (the site counts only what `isPersonsClick` lets through). A join
 *      with no click is "direct" (bot list buttons that skip our site,
 *      Discord's own "Add App", shared links).
 *   Bot lists that only accept a raw discord.com link (discordlist.gg, the
 *   App Directory) use OAuth's redirect instead: their link carries
 *   `redirect_uri=<site>/invite/added&state=<ref>`, Discord sends the person
 *   back with `guild_id`, and that click (with `guildId`) matches only that
 *   guild's join. The bot waits REDIRECT_ATTRIBUTION_WAIT_MS after a fresh
 *   join so the redirect has time to arrive.
 *   3. The bot sends `bot_added` to GA4 through the Measurement Protocol with
 *      that click's client id, so the conversion lands on the visitor's session.
 *
 * Pure module: no I/O, safe to import from client components.
 */

/** Redis list (LPUSH newest first) of JSON InviteClick, trimmed to INVITE_CLICKS_MAX. */
export const INVITE_CLICKS_KEY = "growth:invite_clicks";
export const INVITE_CLICKS_MAX = 500;
/** Redis hash per UTC day: field = ref code, value = click count. Kept 120 days. */
export const inviteDailyKey = (day: string) => `growth:invite_daily:${day}`;
export const INVITE_DAILY_TTL_S = 120 * 86400;
/** SET NX marker so two joins never claim the same click. */
export const inviteClaimKey = (clickId: string) => `growth:invite_claimed:${clickId}`;

/** A join this long after a click still counts as that click's conversion. */
export const ATTRIBUTION_WINDOW_MS = 30 * 60 * 1000;

/** Where Discord sends the person after adding the bot from an OAuth-redirect listing link. */
export const INVITE_ADDED_PATH = "/invite/added";
/** A fresh join waits this long (from its joinedTimestamp) for the OAuth redirect click. */
export const REDIRECT_ATTRIBUTION_WAIT_MS = 15_000;

/** Ref used when nothing better is known. */
export const DIRECT_REF = "direct";

/**
 * Known ref codes. Anything matching REF_PATTERN is accepted, these exist so
 * links stay consistent (one spelling per source) and the admin panel can
 * label them. Bot-list sites: set their "invite URL" field to
 * `${SITE_URL}/invite?ref=<code>`.
 */
export const REF_LABELS: Record<string, string> = {
  direct: "Direct / unknown",
  site: "Website (no campaign)",
  "site-header": "Website header",
  "site-hero": "Website hero",
  "site-gate-step": "Website hero: step 1 sign",
  "site-pricing": "Website pricing",
  "site-install": "Install guide",
  "site-footer": "Website footer",
  "site-cta": "Website final CTA",
  "site-status": "Status page",
  "site-command": "Website: command page",
  "site-compare": "Website: compare page",
  "site-alternative": "Website: alternative-to pages",
  "site-dashboard": "Dashboard",
  "bot-invite": "Bot /invite command",
  "bot-help": "Bot /help menu",
  "bot-welcome": "Bot welcome card",
  "bot-share": "Bot share nudge",
  "bot-player": "Bot player panel",
  topgg: "top.gg",
  discordbotlist: "discordbotlist.com",
  discordbotsgg: "discord.bots.gg",
  botlistme: "botlist.me",
  voidbots: "voidbots.net",
  discordlistgg: "discordlist.gg",
  discordplace: "discord.place",
  radarcord: "radarcord.net",
  discordme: "discord.me",
  thediscordlist: "thediscordlist.com",
  "app-directory": "Discord App Directory",
  github: "GitHub",
  discord: "Discord (links shared in chat)",
  google: "Google search",
  bing: "Bing search",
  duckduckgo: "DuckDuckGo",
  reddit: "Reddit",
  youtube: "YouTube",
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  claude: "Claude",
  gemini: "Gemini",
  copilot: "Copilot",
  "meta-ai": "Meta AI",
  deepseek: "DeepSeek",
  grok: "Grok",
  llms: "llms.txt (AI assistants)",
  support: "Support server",
  patreon: "Patreon page",
  "spotify-site": "spotify.checkleaked.cc (entity pages)"
};

/** Lowercase letters, digits and hyphens; referral codes look like `u-<discord id>`. */
const REF_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Normalizes a ref/utm value into one spelling, or null when it is unusable. */
export function normalizeRef(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_.]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return REF_PATTERN.test(value) ? value : null;
}

/**
 * Whether an OAuth `state` may become a join's ref: listing codes only. The
 * redirect page is public, so referral codes (`u-<id>`, they pay vote
 * rewards), placements and "direct" are refused.
 */
export function isRedirectStateRef(ref: string | null | undefined): boolean {
  if (!ref || ref === DIRECT_REF || isPlacementRef(ref) || ref.startsWith("u-")) return false;
  return Object.prototype.hasOwnProperty.call(REF_LABELS, ref);
}

/** Label for the admin panel: known code, referral, or the raw code. */
export function refLabel(ref: string): string {
  if (REF_LABELS[ref]) return REF_LABELS[ref];
  if (/^u-\d{15,22}$/.test(ref)) return `Referral (${ref.slice(2)})`;
  return ref;
}

/**
 * Website button codes (`site-hero`, `site-pricing`…) say WHERE on our site
 * the click happened, not where the visitor came from. They are stored as
 * `placement`, and the channel (`ref`) comes from utm/first touch instead.
 */
export function isPlacementRef(ref: string | null | undefined): boolean {
  return typeof ref === "string" && ref.startsWith("site-");
}

export interface InviteClick {
  /** Random id, used for the claim marker. */
  id: string;
  /** ms epoch of the click. */
  ts: number;
  /**
   * Channel: external `?ref=` (bot list, bot surface, referral), else
   * `utm_source`, else first-touch source, else the placement, else "site".
   */
  ref: string;
  /** Which website button was clicked (`site-hero`…), when the click came from our site. */
  placement?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  /** GA4 client id parsed from `_ga` (only present when analytics consent allowed the cookie). */
  gaClientId?: string;
  /** GA4 session id parsed from `_ga_<container>`. */
  gaSessionId?: string;
  /** ISO country from Cloudflare (`cf-ipcountry`). */
  country?: string;
  /** Which Bypass bot the link was for (1 = primary). */
  instance?: number;
  /** Set on OAuth-redirect clicks: the guild Discord says the bot was added to. Matches only that guild. */
  guildId?: string;
  /**
   * The browser had run the site's own script on an earlier page: it sent the
   * first-touch cookie (FIRST_TOUCH_COOKIE). Recorded to tell visitors from
   * programs that follow the site's buttons without running it (2026-12-13:
   * ~25 website-button clicks a day from countries GA4 and Clarity never see,
   * and 0 joins from them).
   */
  siteJs?: boolean;
  /** The press was a client-side navigation of a loaded page (Next's `RSC: 1` request header). */
  router?: boolean;
}

export interface Attribution {
  ref: string;
  click?: InviteClick;
}

/**
 * The click a join at `joinTs` came from: the newest unclaimed click no older
 * than the window (and not from the future, with 60 s of clock skew allowed).
 * `clicks` may be in any order; `claimed` holds ids already used by other joins.
 * A click tagged with a `guildId` (OAuth redirect) only matches that guild,
 * and beats any time-matched click.
 */
export function pickAttribution(
  clicks: InviteClick[],
  joinTs: number,
  claimed: ReadonlySet<string> = new Set(),
  instance = 1,
  guildId?: string
): Attribution {
  const exact = (c: InviteClick) => (guildId !== undefined && c.guildId === guildId ? 1 : 0);
  const candidates = clicks
    .filter((c) => c && typeof c.ts === "number" && typeof c.id === "string")
    .filter((c) => (c.instance ?? 1) === instance)
    .filter((c) => !claimed.has(c.id))
    .filter((c) => c.guildId === undefined || exact(c) === 1)
    .filter((c) => c.ts <= joinTs + 60_000 && joinTs - c.ts <= ATTRIBUTION_WINDOW_MS)
    .sort((a, b) => exact(b) - exact(a) || b.ts - a.ts);
  const click = candidates[0];
  return click ? { ref: click.ref, click } : { ref: DIRECT_REF };
}

/** `_ga` = `GA1.1.<random>.<timestamp>` → client id `<random>.<timestamp>`. */
export function parseGaClientId(cookie: string | undefined | null): string | undefined {
  if (!cookie) return undefined;
  const parts = cookie.split(".");
  if (parts.length < 4) return undefined;
  const id = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  return /^\d+\.\d+$/.test(id) ? id : undefined;
}

/**
 * `_ga_<container>` holds the session id in two formats:
 *   GS1.1.<session_id>.<count>.<engaged>.<last>…   (legacy)
 *   GS2.1.s<session_id>$o<count>$g<engaged>$t<last>… (2025+)
 */
export function parseGaSessionId(cookie: string | undefined | null): string | undefined {
  if (!cookie) return undefined;
  const gs2 = /(?:^|[.$])s(\d{9,11})(?:\$|$)/.exec(cookie);
  if (cookie.startsWith("GS2") && gs2) return gs2[1];
  const parts = cookie.split(".");
  if (cookie.startsWith("GS1") && parts.length >= 3 && /^\d{9,11}$/.test(parts[2])) return parts[2];
  return undefined;
}

// ── First touch ─────────────────────────────────────────────────────────────

/**
 * First-party cookie written by the site on a visitor's first landing (only
 * when analytics is allowed): where they originally came from. `/invite`
 * falls back to it when the click itself carries no ref, so a visitor who
 * arrived from top.gg and clicked "Add" three pages later still counts as top.gg.
 */
export const FIRST_TOUCH_COOKIE = "bp_ft";
export const FIRST_TOUCH_MAX_AGE_S = 90 * 86400;

export interface FirstTouch {
  /** utm_source, else `ref`, else referrer host (e.g. "top-gg"), else "direct". Normalized. */
  s: string;
  /** utm_medium (normalized) or "referral"/"none". */
  m?: string;
  /** utm_campaign (normalized). */
  c?: string;
  /** Landing path, max 80 chars. */
  l?: string;
  /** ms epoch of the first visit. */
  t: number;
}

export function serializeFirstTouch(ft: FirstTouch): string {
  return encodeURIComponent(JSON.stringify(ft));
}

export function parseFirstTouch(raw: string | undefined | null): FirstTouch | null {
  if (!raw) return null;
  try {
    let text = raw;
    // Cookie values can arrive encoded once (document.cookie) or twice (some proxies).
    for (let i = 0; i < 3 && text.startsWith("%"); i++) text = decodeURIComponent(text);
    const v = JSON.parse(text) as Partial<FirstTouch>;
    const s = normalizeRef(v.s);
    if (!s || typeof v.t !== "number") return null;
    return {
      s,
      m: normalizeRef(v.m) ?? undefined,
      c: normalizeRef(v.c) ?? undefined,
      l: typeof v.l === "string" ? v.l.slice(0, 80) : undefined,
      t: v.t
    };
  } catch {
    return null;
  }
}

/** Referrer hosts that have a ref code, so "came from top.gg" and "?ref=topgg" count as one source. */
const HOST_REFS: [RegExp, string][] = [
  // AI assistants first: gemini.google.com must not fall into "google".
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/(^|\.)claude\.ai$/, "claude"],
  [/(^|\.)gemini\.google\.com$/, "gemini"],
  [/(^|\.)copilot\.microsoft\.com$/, "copilot"],
  // meta.ai sends its outbound links through the l.meta.ai shim (12-13: a 76-member server came that way).
  [/(^|\.)meta\.ai$/, "meta-ai"],
  [/(^|\.)deepseek\.com$/, "deepseek"],
  [/(^|\.)(grok\.com|x\.ai)$/, "grok"],
  [/(^|\.)top\.gg$/, "topgg"],
  [/(^|\.)discordbotlist\.com$/, "discordbotlist"],
  [/(^|\.)discord\.bots\.gg$/, "discordbotsgg"],
  [/(^|\.)botlist\.me$/, "botlistme"],
  [/(^|\.)voidbots\.net$/, "voidbots"],
  [/(^|\.)discordlist\.gg$/, "discordlistgg"],
  [/(^|\.)discord\.place$/, "discordplace"],
  [/(^|\.)radarcord\.net$/, "radarcord"],
  [/(^|\.)thediscordlist\.com$/, "thediscordlist"],
  [/(^|\.)github\.com$/, "github"],
  [/(^|\.)patreon\.com$/, "patreon"],
  [/(^|\.)(discord\.com|discord\.gg|discordapp\.com)$/, "discord"],
  [/(^|\.)(google\.[a-z.]+)$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)(reddit\.com|redd\.it)$/, "reddit"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"]
];

export function refForHost(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, "");
  for (const [re, code] of HOST_REFS) if (re.test(h)) return code;
  return normalizeRef(h) ?? "referral";
}

/**
 * A `utm_source` as a ref code. Some sources put their own host there
 * (ChatGPT tags every link it cites `?utm_source=chatgpt.com`): a value shaped
 * like a host maps like that referrer, so it lands in the same channel
 * ("chatgpt", not "chatgpt-com"). Anything else is normalized as before.
 */
export function sourceRef(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) return refForHost(value);
  return normalizeRef(value);
}

/**
 * The visit's source from its URL and referrer, normalized like refs:
 * ?ref= wins, then utm_source, then the referrer's host (known hosts map to
 * their code, "top.gg" → "topgg"; others become "example-com"), then "direct".
 * Same-site referrers are ignored.
 */
export function sourceFromVisit(search: URLSearchParams, referrer: string, ownHost: string): Omit<FirstTouch, "t" | "l"> {
  const ref = normalizeRef(search.get("ref"));
  const utmSource = sourceRef(search.get("utm_source"));
  const medium = normalizeRef(search.get("utm_medium")) ?? undefined;
  const campaign = normalizeRef(search.get("utm_campaign")) ?? undefined;
  if (ref) return { s: ref, m: medium ?? "ref", c: campaign };
  if (utmSource) return { s: utmSource, m: medium, c: campaign };
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, "");
    if (host && host !== ownHost && !host.endsWith(`.${ownHost}`)) {
      return { s: refForHost(host), m: "referral" };
    }
  } catch {
    /* no or invalid referrer */
  }
  return { s: DIRECT_REF, m: "none" };
}

/** Bucket for member counts, so GA never sees exact server sizes. */
export function memberBucket(count: number | undefined): string {
  const n = Number(count) || 0;
  if (n < 10) return "1-9";
  if (n < 50) return "10-49";
  if (n < 250) return "50-249";
  if (n < 1000) return "250-999";
  if (n < 10000) return "1k-10k";
  return "10k+";
}

/**
 * A site link opened from Discord, tagged so GA shows which bot surface sent
 * the visit: `utm_source=discord&utm_medium=bot&utm_campaign=<surface>`.
 */
export function botSiteLink(siteUrl: string, path: string, campaign: string, content?: string): string {
  const url = new URL(path.startsWith("http") ? path : `${siteUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`);
  url.searchParams.set("utm_source", "discord");
  url.searchParams.set("utm_medium", "bot");
  url.searchParams.set("utm_campaign", campaign);
  if (content) url.searchParams.set("utm_content", content);
  return url.toString();
}

/** `${site}/invite?ref=<ref>`: the tracked way to send someone to Discord's add-bot screen. */
export function trackedInviteUrl(siteUrl: string, ref: string): string {
  const code = normalizeRef(ref) ?? "site";
  return `${siteUrl.replace(/\/+$/, "")}/invite?ref=${encodeURIComponent(code)}`;
}

/** Personal referral code for a Discord user, as `/invite` puts it in the link. */
export function referralRef(userId: string): string {
  return `u-${userId}`;
}

/** A referred server must have at least this many members to count. */
export const REFERRAL_MIN_MEMBERS = 3;

// ── Feedback ────────────────────────────────────────────────────────────────

export const FEEDBACK_KINDS = ["idea", "bug", "praise", "other", "nps"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
/**
 * Where a piece of feedback was given: the website, the dashboard, the bot's
 * /feedback modal, the 👍/👎 on the player card when a session ends
 * ("session"), or the one-time day-3 check-in card ("checkin").
 */
export const FEEDBACK_SOURCES = ["site", "dashboard", "bot", "session", "checkin"] as const;
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];
/** A one-tap answer: 👍 or 👎. */
export const FEEDBACK_RATINGS = ["up", "down"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];
/** What went wrong, picked in the 👎 modal. */
export const FEEDBACK_REASONS = ["sound", "notFound", "cutOut", "feature", "other"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
/** What a 👎 said went wrong, in the staff's language (staff channel, owner console). */
export const FEEDBACK_REASON_LABELS: Record<FeedbackReason, string> = {
  sound: "Sound quality",
  notFound: "Couldn't find the song",
  cutOut: "Music cut out or stopped",
  feature: "Missing a feature",
  other: "Something else"
};

/** The song a session ended on, kept with its 👍/👎. */
export interface FeedbackTrack {
  title: string;
  author?: string;
  url?: string;
}

/** Mongo collection `feedbacks` (shared by bot and dashboard). */
export interface FeedbackRecord {
  kind: FeedbackKind;
  source: FeedbackSource;
  message: string;
  /** 0-10 for NPS, 1-5 for ratings; absent otherwise. */
  score?: number;
  /** Optional reply channel the person typed (Discord tag or email). */
  contact?: string;
  /** The person allowed us to quote the message publicly (testimonials). */
  quoteOk?: boolean;
  /**
   * Owner-controlled: shown on the landing page. Only ever set on items with
   * quoteOk (the admin API refuses otherwise, and the public read checks both).
   */
  featured?: boolean;
  /** When the owner last featured it. */
  featuredAt?: Date;
  /** Short line the owner writes under the quote ("runs a 300-member gaming server"). */
  quoteAttribution?: string;
  /** Discord ids when known (logged-in dashboard user or bot interaction). */
  userId?: string;
  userName?: string;
  guildId?: string;
  /** Page path or bot command the feedback came from. */
  context?: string;
  /** One-tap answers (sources "session" and "checkin"): 👍 or 👎. */
  rating?: FeedbackRating;
  /** 👎 answers: what went wrong. */
  reason?: FeedbackReason;
  /** Session answers: the last song of the session. */
  track?: FeedbackTrack;
  locale?: string;
  country?: string;
  status: "new" | "read" | "done";
  createdAt: Date;
}

export const FEEDBACK_MESSAGE_MAX = 2000;
export const FEEDBACK_CONTACT_MAX = 120;
export const FEEDBACK_ATTRIBUTION_MAX = 80;

/** Net Promoter Score from 0-10 scores: % promoters (9-10) minus % detractors (0-6). */
export function netPromoterScore(scores: number[]): number | null {
  const valid = scores.filter((s) => Number.isFinite(s) && s >= 0 && s <= 10);
  if (!valid.length) return null;
  const promoters = valid.filter((s) => s >= 9).length;
  const detractors = valid.filter((s) => s <= 6).length;
  return Math.round(((promoters - detractors) / valid.length) * 100);
}
