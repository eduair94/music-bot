/**
 * `/invite` click logging, pure part: turn the request (query, cookies,
 * headers) into the InviteClick the bot later matches against a server join
 * (see shared/growth.ts for the attribution design). No I/O here, so it is
 * unit tested; app/(landing)/invite/page.tsx does the Redis write.
 */
import {
  DIRECT_REF,
  FIRST_TOUCH_COOKIE,
  type InviteClick,
  isPlacementRef,
  isRedirectStateRef,
  normalizeRef,
  sourceRef,
  parseFirstTouch,
  parseGaClientId,
  parseGaSessionId,
} from "../../../shared/growth";
import { FLEET_FREE_INSTANCES, parseInstance } from "../../../shared/fleet";

export type SearchParamsLike = Record<string, string | string[] | undefined>;

export interface InviteRequest {
  searchParams: SearchParamsLike;
  /** Cookie name → value. */
  cookies: Record<string, string | undefined>;
  /** Lowercase header name → value. */
  headers: Record<string, string | null | undefined>;
  /** NEXT_PUBLIC_GA_ID, used to find the `_ga_<container>` cookie. */
  gaMeasurementId?: string;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The request headers click logging reads, lowercase. */
const READ_HEADERS = [
  "user-agent",
  "cf-ipcountry",
  "next-router-prefetch",
  "purpose",
  "sec-purpose",
  "x-purpose",
  "sec-fetch-site",
  "rsc",
] as const;

/** Those headers, from whatever holds the request's (`next/headers` on the server). */
export function inviteHeaders(get: (name: string) => string | null | undefined): InviteRequest["headers"] {
  return Object.fromEntries(READ_HEADERS.map((name) => [name, get(name)]));
}

/**
 * Requests that are not a person clicking "Add": link unfurlers (Discordbot
 * fetches every `/invite?ref=u-…` pasted in chat, which would otherwise claim
 * the next real join), crawlers and router prefetches.
 */
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|skype|headless|lighthouse|curl|wget|python-requests|axios|node-fetch/i;

export function isNonHumanRequest(headers: InviteRequest["headers"]): boolean {
  if (headers["next-router-prefetch"]) return true;
  const purpose = `${headers["purpose"] ?? ""} ${headers["sec-purpose"] ?? ""} ${headers["x-purpose"] ?? ""}`;
  if (/prefetch|prerender/i.test(purpose)) return true;
  const ua = headers["user-agent"] ?? "";
  // "CUBOT" is a phone brand, not a crawler.
  return !ua || BOT_UA.test(ua.replace(/cubot/gi, ""));
}

/**
 * Where the navigation started, as the browser reports it (`Sec-Fetch-Site`;
 * Chrome 76, Firefox 90, Safari 16.4): `same-origin` or `same-site` for a
 * page of this site, `cross-site` for a link on another site, `none` for a
 * browser sent straight to the address. Empty for an HTTP client that only
 * wears a browser's name: it says nothing.
 */
function navigationFrom(headers: InviteRequest["headers"]): string {
  return (headers["sec-fetch-site"] ?? "").trim().toLowerCase();
}

/** Whether the navigation started on a page of this site. */
export function isPressOnSite(headers: InviteRequest["headers"]): boolean {
  const from = navigationFrom(headers);
  return from === "same-origin" || from === "same-site";
}

/**
 * Whether the request is a person's click to log. Besides the unfurlers,
 * crawlers and prefetches of `isNonHumanRequest`:
 *  - it must come from a browser, which always says where a navigation
 *    started; programs that collect links and fetch them with a browser's
 *    user agent do not;
 *  - a website button's link (`?ref=site-hero`) counts only when the button
 *    was pressed on the site. Fetched links look like a visitor pressing
 *    every button of a page in the same second, and such a "click" could
 *    then claim the next real join. Links that live outside the site
 *    (listings, referral links, the bare address) are reached from anywhere.
 * The price: clicks from browsers too old to say where a navigation started
 * are not counted.
 */
export function isPersonsClick(searchParams: SearchParamsLike, headers: InviteRequest["headers"]): boolean {
  if (isNonHumanRequest(headers) || !navigationFrom(headers)) return false;
  return !isPlacementRef(normalizeRef(first(searchParams.ref))) || isPressOnSite(headers);
}

/** The `_ga_<container>` cookie: the configured property's, else the first `_ga_*` one. */
export function gaSessionCookie(cookies: InviteRequest["cookies"], gaMeasurementId?: string): string | undefined {
  const container = gaMeasurementId?.trim().replace(/^G-/i, "");
  if (container) {
    const own = cookies[`_ga_${container}`];
    if (own) return own;
  }
  const name = Object.keys(cookies).find((k) => k.startsWith("_ga_") && cookies[k]);
  return name ? cookies[name] : undefined;
}

/** Fleet instance the link asks for (`?bot=2..4`); 1 when absent or invalid. */
export function requestedInstance(searchParams: SearchParamsLike): number {
  const n = parseInstance(first(searchParams.bot));
  return n && n >= 2 && n <= FLEET_FREE_INSTANCES ? n : 1;
}

/** ISO country from Cloudflare; "XX" (unknown) and "T1" (Tor) are dropped. */
export function countryFrom(value: string | null | undefined): string | undefined {
  const code = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== "XX" ? code : undefined;
}

/**
 * ref (channel) = external `?ref=` → `utm_source` → first-touch source →
 * website placement → "site". A website button's `?ref=site-hero` is the
 * placement, not the channel: a visitor who came from top.gg and clicked the
 * hero is `ref=topgg, placement=site-hero`.
 * A first touch of "direct" (typed URL) says nothing about this click, so it
 * falls through too: "direct" stays reserved for joins with no click.
 */
export function buildInviteClick(req: InviteRequest, id: string, now: number, instance = 1): InviteClick {
  const sp = req.searchParams;
  const utmSource = normalizeRef(first(sp.utm_source)) ?? undefined;
  const utmMedium = normalizeRef(first(sp.utm_medium)) ?? undefined;
  const utmCampaign = normalizeRef(first(sp.utm_campaign)) ?? undefined;
  const firstTouch = parseFirstTouch(req.cookies[FIRST_TOUCH_COOKIE]);
  const touchRef = firstTouch && firstTouch.s !== DIRECT_REF ? firstTouch.s : null;

  const rawRef = normalizeRef(first(sp.ref));
  const placement = isPlacementRef(rawRef) ? rawRef! : undefined;
  const explicit = (placement ? null : rawRef) ?? sourceRef(first(sp.utm_source)) ?? null;
  const ref = explicit ?? touchRef ?? placement ?? "site";
  const fromTouch = !explicit && Boolean(touchRef);

  const click: InviteClick = {
    id,
    ts: now,
    ref,
    placement,
    utmSource,
    utmMedium: utmMedium ?? (fromTouch ? firstTouch?.m : undefined),
    utmCampaign: utmCampaign ?? (fromTouch ? firstTouch?.c : undefined),
    gaClientId: parseGaClientId(req.cookies._ga),
    gaSessionId: parseGaSessionId(gaSessionCookie(req.cookies, req.gaMeasurementId)),
    country: countryFrom(req.headers["cf-ipcountry"]),
    instance,
    // Signals only, no identifiers: did this browser run the site, was this a press on a loaded page.
    siteJs: Boolean(req.cookies[FIRST_TOUCH_COOKIE]),
    router: (req.headers["rsc"] ?? "").trim() === "1",
  };
  // Drop undefined fields so the stored JSON stays small.
  for (const key of Object.keys(click) as (keyof InviteClick)[]) {
    if (click[key] === undefined) delete click[key];
  }
  return click;
}

/** The server Discord says the bot was just added to (`guild_id` of its OAuth redirect), or null. */
export function addedGuildId(searchParams: SearchParamsLike): string | null {
  const guildId = first(searchParams.guild_id)?.trim() ?? "";
  return /^\d{17,20}$/.test(guildId) ? guildId : null;
}

/**
 * `/invite/added` (Discord's OAuth redirect after adding the bot from a
 * listing's raw link): a click for exactly that guild, with the listing's
 * `state` as ref. Null when the add was cancelled (`error`), the guild id is
 * not a snowflake, or the state is not a listing code (see isRedirectStateRef).
 * Null too when the request comes from this site: Discord returns to the
 * English address, and a browser in another language then loads the page
 * again under its own (`/es/invite/added`, same query). That second load is
 * the same return, not another one. The OAuth `code` is never read.
 */
export function buildRedirectClick(req: InviteRequest, id: string, now: number): InviteClick | null {
  const sp = req.searchParams;
  if (first(sp.error) || isPressOnSite(req.headers)) return null;
  const guildId = addedGuildId(sp);
  if (!guildId) return null;
  const ref = normalizeRef(first(sp.state));
  if (!isRedirectStateRef(ref)) return null;
  return { ...buildInviteClick({ ...req, searchParams: { ref: ref! } }, id, now, 1), guildId };
}

/** UTC `yyyy-mm-dd` for the daily click hash. */
export function utcDayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}
