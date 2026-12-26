/**
 * Plain-http visits to the public site go to https. Cloudflare serves both
 * schemes and the tunnel reaches us over http either way, so the visitor's
 * scheme is only in `CF-Visitor` (`{"scheme":"http"}`). `X-Forwarded-Proto`
 * is not trusted: a proxy in between may set it to its own hop's scheme and
 * an https visitor would loop. Requests that did not come through
 * Cloudflare for a real host name (local dev, health checks on an IP or
 * localhost) are left alone. The host comes from the request headers (what
 * the visitor typed), not from the URL the app server built.
 */
export function httpsRedirectUrl(url: URL, headers: Headers): string | null {
  const host = publicHost(url, headers);
  if (!host || visitorScheme(headers) !== "http") return null;
  return `https://${host}${url.pathname}${url.search}`;
}

/** The site's name as the visitor typed it, without a port; null on localhost or an IP. */
export function publicHost(url: URL, headers: Headers): string | null {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? url.host).split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
  if (!host.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.endsWith(".localhost")) return null;
  return host;
}

function visitorScheme(headers: Headers): string | null {
  const visitor = headers.get("cf-visitor");
  if (!visitor) return null;
  try {
    const scheme = (JSON.parse(visitor) as { scheme?: unknown }).scheme;
    return typeof scheme === "string" ? scheme.toLowerCase() : null;
  } catch {
    return null;
  }
}
