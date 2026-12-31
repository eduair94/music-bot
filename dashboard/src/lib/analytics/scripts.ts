/**
 * Inline bootstrap scripts for gtag.js and Clarity. They read the stored
 * consent choice when they run (not when React rendered them), so a choice
 * made before a lazily loaded tag starts is still the one it sees.
 */

import { CONSENT_COUNTRIES, CONSENT_KEY, GEO_KEY, INTERNAL_KEY, type PageGroup } from "./config";

const js = (value: unknown) => JSON.stringify(value);

/** How long after `load` a visitor who never interacts still gets the analytics tags. */
export const ENGAGE_FALLBACK_MS = 8000;

/**
 * JS that calls the global-scope function named `fn` once: on the visitor's
 * first scroll, pointer, touch or key input, or ENGAGE_FALLBACK_MS after the
 * window `load` event, whichever comes first. Third-party tags started this
 * way stay off the critical path while the page renders and hydrates; a
 * visitor who leaves within that time without touching the page is not
 * counted by GA or Clarity.
 */
export function whenEngaged(fn: string): string {
  return [
    "(function(){var d=false,E=['scroll','pointerdown','keydown','touchstart','mousemove','wheel'],o={passive:true,capture:true};",
    `function go(){if(d)return;d=true;E.forEach(function(e){window.removeEventListener(e,go,o)});${fn}();}`,
    "E.forEach(function(e){window.addEventListener(e,go,o)});",
    `function T(){setTimeout(go,${ENGAGE_FALLBACK_MS});}`,
    "if(document.readyState==='complete')T();else window.addEventListener('load',T,{once:true});",
    "})();",
  ].join("");
}

const DENIED_ADS = "ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'";

/**
 * JS that adds to `n` (internal traffic) the browsers no person drives:
 * Lighthouse and PageSpeed Insights, headless Chrome, and any browser under
 * automation (WebDriver, Playwright, Puppeteer set `navigator.webdriver`).
 * Our own audits were 8 of 18 GA4 sessions in the week of 2026-11-29.
 */
const AUTOMATED =
  "try{n=n||navigator.webdriver===true||/HeadlessChrome|Chrome-Lighthouse/.test(navigator.userAgent);}catch(e){}";

/**
 * GA4 with Consent Mode v2: analytics denied by default in the consent
 * countries (Google geolocates the hit), granted elsewhere, ads always denied.
 * When our own lookup (Cloudflare country, cached in bp_geo) already said this
 * visitor must be asked, the global default is denied too, so the two
 * geolocations disagreeing never sets cookies before a choice. A stored choice
 * is applied before `config`, so the first page_view already carries it. Enhanced measurement sends the page views (including client-side
 * route changes), so nothing here sends one by hand.
 *
 * gtag.js itself is injected from here as a plain async script (Google's own
 * snippet) rather than a `next/script` src: Next preloads those in <head> at
 * high priority, and the 150 KB download then competed with the fonts and CSS
 * for the LCP (Lighthouse mobile: LCP about 3.0 s → 4.0-4.3 s).
 *
 * The download waits for the visitor's first interaction, or ENGAGE_FALLBACK_MS
 * after load (see `whenEngaged`): parsing and running gtag.js (~180 KB) cost
 * ~200 ms of main-thread blocking on throttled mobile, right when the page
 * hydrates. The queue, consent and config above run right away, so events
 * tracked before then sit in dataLayer in order and gtag.js replays them when
 * it arrives.
 */
export function gtagInitScript(id: string, group: PageGroup): string {
  return [
    "(function(){",
    "window.dataLayer=window.dataLayer||[];",
    "function gtag(){window.dataLayer.push(arguments);}",
    "window.gtag=gtag;",
    `gtag('consent','default',{analytics_storage:'denied',${DENIED_ADS},wait_for_update:500,region:${js(CONSENT_COUNTRIES)}});`,
    "var c=null,n=false,g=null;",
    `try{c=localStorage.getItem(${js(CONSENT_KEY)});n=localStorage.getItem(${js(INTERNAL_KEY)})==='1';g=JSON.parse(localStorage.getItem(${js(GEO_KEY)})||'null');}catch(e){}`,
    AUTOMATED,
    `gtag('consent','default',{analytics_storage:g&&g.r===true?'denied':'granted',${DENIED_ADS}});`,
    "if(c==='granted'||c==='denied')gtag('consent','update',{analytics_storage:c});",
    "gtag('js',new Date());",
    `var p={page_group:${js(group)},content_group:${js(group)}};`,
    "if(n)p.traffic_type='internal';",
    `gtag('config',${js(id)},p);`,
    "function L(){var s=document.createElement('script');s.async=true;",
    `s.src=${js(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`)};`,
    "document.head.appendChild(s);}",
    whenEngaged("L"),
    "})();",
  ].join("");
}

/**
 * Microsoft's standard Clarity snippet, then the consent signal: the stored
 * choice, or "denied" while a visitor who must be asked has not answered
 * (`mustAsk`), so Clarity sets no cookies until they accept.
 *
 * The `clarity()` queue exists at once (so the calls below are kept), but the
 * tag itself loads only via `whenEngaged`: clarity.ms and its Bing sync set
 * third-party cookies and block the main thread ~160 ms on throttled mobile.
 */
export function clarityScript(id: string, group: PageGroup, mustAsk: boolean): string {
  return [
    "(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};",
    "function C(){",
    't=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;',
    "y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);}",
    whenEngaged("C"),
    `})(window,document,"clarity","script",${js(id)});`,
    "(function(){var k=null,n=false;",
    `try{k=localStorage.getItem(${js(CONSENT_KEY)});n=localStorage.getItem(${js(INTERNAL_KEY)})==='1';}catch(e){}`,
    AUTOMATED,
    `if(k!=='granted'&&k!=='denied'&&${mustAsk ? "true" : "false"})k='denied';`,
    "if(k==='granted'||k==='denied')window.clarity('consentv2',{ad_Storage:'denied',analytics_Storage:k});",
    `window.clarity('set','page_group',${js(group)});`,
    "if(n)window.clarity('set','internal','1');",
    "})();",
  ].join("");
}

/**
 * For the page Discord returns to after adding the bot: takes the OAuth `code`
 * out of the address. Nothing here exchanges it, and GA4 and Clarity would keep
 * it with the page's address, or as the referrer of the next page. Runs while the
 * page is parsed, before both read it and before the language redirect copies it.
 */
export const DROP_OAUTH_CODE_SCRIPT = [
  "(function(){try{var u=new URL(location.href);if(!u.searchParams.has('code'))return;",
  "u.searchParams.delete('code');history.replaceState(history.state,'',u.pathname+u.search+u.hash);",
  "}catch(e){}})();",
].join("");
