/**
 * Sentry error reporting for the website (project eduardo-vn/bypass-web).
 *
 * Browser: Sentry's lazy Loader Script (a ~2 KB stub that downloads the SDK
 * only when an error happens), so a page without errors pays nothing.
 * Server: errors from pages, layouts and route handlers reach
 * `onRequestError` in instrumentation.ts and are posted to Sentry's envelope
 * endpoint with plain fetch (lib/sentry-server.ts): no SDK, no OpenTelemetry
 * in the image that builds next to the bots.
 *
 * The DSN is a public value (it ships in every browser bundle); the env var
 * overrides it, e.g. with an empty string to turn reporting off.
 */

const DEFAULT_DSN = "https://c2c2c2f0a49d76c47eecc7817b9d2ee8@o565953.ingest.us.sentry.io/4512582355779584";

export const SENTRY_DSN = (process.env.NEXT_PUBLIC_SENTRY_DSN ?? DEFAULT_DSN).trim();

export interface ParsedDsn {
  publicKey: string;
  host: string;
  projectId: string;
}

/** The parts of a DSN (`https://<key>@<host>/<project>`), or null when it is not one. */
export function parseDsn(dsn: string): ParsedDsn | null {
  const m = /^https:\/\/([a-f0-9]{16,64})@([a-z0-9.-]+)\/(\d+)$/i.exec(dsn);
  return m ? { publicKey: m[1], host: m[2], projectId: m[3] } : null;
}

/** The lazy Loader Script URL for the DSN's key, or null when reporting is off. */
export function sentryLoaderUrl(dsn = SENTRY_DSN): string | null {
  const parsed = parseDsn(dsn);
  return parsed ? `https://js.sentry-cdn.com/${parsed.publicKey}.min.js` : null;
}

/**
 * Runs before the loader's SDK starts (Sentry calls `window.sentryOnLoad`):
 * no PII, owner browsers and automation dropped, browser-extension and
 * cross-origin script noise ignored.
 */
export function sentryOnLoadScript(environment: string): string {
  return [
    "window.sentryOnLoad=function(){",
    "var internal=false;try{internal=localStorage.getItem('bp_internal')==='1'||navigator.webdriver===true||/HeadlessChrome|Chrome-Lighthouse/.test(navigator.userAgent);}catch(e){}",
    "Sentry.init({",
    `environment:${JSON.stringify(environment)},`,
    "sendDefaultPii:false,",
    "ignoreErrors:['ResizeObserver loop limit exceeded','ResizeObserver loop completed with undelivered notifications','Non-Error promise rejection captured'],",
    "denyUrls:[/^chrome-extension:\\/\\//,/^moz-extension:\\/\\//,/^safari-(web-)?extension:/],",
    "beforeSend:function(e){return internal?null:e;}",
    "});};",
  ].join("");
}
