import dns from "dns";
import http from "http";
import https from "https";
import net from "net";
import { Readable } from "stream";

/**
 * `fetch` for addresses that come from outside: radio station streams,
 * podcast feeds and their audio files. Any of them can name (or redirect to)
 * an address inside our own network, such as the Docker network, the cloud
 * metadata service or the machine itself, and the bot would fetch it for
 * them. This fetch only connects to public addresses:
 *  - http and https only, at most MAX_REDIRECTS redirects, each one checked;
 *  - every address a name resolves to must be public, checked in the
 *    connection's own DNS lookup, so a name that answers differently the
 *    second time (DNS rebinding) cannot slip through;
 *  - addresses written as such are checked before connecting.
 * A server whose answer breaks the letter of HTTP is asked once more with
 * Node's lenient parser: every station of one big German radio network ends
 * its status line without the carriage return (2026-12-30: 5 of 330 listed
 * stations, and the first one a new server heard fail). Each connection here
 * carries a single request and is never shared, so there is no second answer
 * a loosely read one could be confused with.
 * It answers with a standard `Response`, so callers use it like fetch.
 * No compression is asked for, so bodies arrive as the server stored them.
 */

const MAX_REDIRECTS = 5;

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT (and Tailscale)
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4] // reserved, broadcast
] as const) {
  blocked.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::", 96], // IPv4-compatible (deprecated)
  // IPv4-mapped addresses (::ffff:a.b.c.d) need no rule: BlockList judges them by the IPv4 rules above.
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64], // discard
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (embeds any IPv4)
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10],
  ["ff00::", 8] // multicast
] as const) {
  blocked.addSubnet(address, prefix, "ipv6");
}

/** Whether `address` (an IP) is on the public internet. False for anything that is not an IP. */
export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (!family) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

class RefusedAddressError extends Error {
  readonly code = "EADDRREFUSED";
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** A DNS lookup for net.connect that fails unless every address of the name is allowed. */
function guardedLookup(allow: (address: string) => boolean) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback): void => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, "");
      const list = addresses as dns.LookupAddress[];
      if (!list.length || list.some((a) => !allow(a.address))) {
        return callback(new RefusedAddressError(`${hostname} resolves to a private address`), "");
      }
      if (options?.all) callback(null, list);
      else callback(null, list[0].address, list[0].family);
    });
  };
}

/** Whether a request failed because the server's answer is not strict HTTP (Node's `HPE_…` parser errors), and not for its size. */
function isMalformedAnswer(error: NodeJS.ErrnoException): boolean {
  return Boolean(error.code?.startsWith("HPE_")) && error.code !== "HPE_HEADER_OVERFLOW";
}

function toResponse(res: http.IncomingMessage, method: string): Response {
  const status = res.statusCode ?? 0;
  if (status < 200 || status > 599) {
    res.destroy();
    throw new Error(`the server answered HTTP ${status}`);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  const noBody = method === "HEAD" || status === 204 || status === 205 || status === 304;
  if (noBody) res.resume();
  const body = noBody ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>);
  return new Response(body, { status, statusText: res.statusMessage ?? "", headers });
}

export interface SafeFetchOptions {
  /** Which addresses may be connected to (tests only: the default is public addresses). */
  allowAddress?: (address: string) => boolean;
  maxRedirects?: number;
}

export function createSafeFetch(options: SafeFetchOptions = {}): typeof fetch {
  const allow = options.allowAddress ?? isPublicAddress;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const lookup = guardedLookup(allow);
  // Own agents: never a pooled connection opened by code that did not check the address.
  const agents = { "http:": new http.Agent({ keepAlive: false }), "https:": new https.Agent({ keepAlive: false }) };

  const once = (url: URL, method: string, headers: Record<string, string>, signal?: AbortSignal | null, lenient = false): Promise<http.IncomingMessage> =>
    new Promise((resolve, reject) => {
      const client = url.protocol === "https:" ? https : http;
      const agent = agents[url.protocol as "http:" | "https:"];
      const req = client.request(url, { method, headers, agent, lookup, signal: signal ?? undefined, insecureHTTPParser: lenient }, resolve);
      req.on("error", reject);
      req.end();
    });

  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    let url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    for (let hop = 0; ; hop++) {
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`refused a ${url.protocol} address`);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (net.isIP(host) && !allow(host)) throw new RefusedAddressError(`refused a private address (${host})`);
      const target = url;
      const res = await once(target, method, headers, init.signal).catch((error: NodeJS.ErrnoException) => {
        if (method !== "GET" || !isMalformedAnswer(error)) throw error;
        return once(target, method, headers, init.signal, true);
      });
      const location = res.headers.location;
      if ((res.statusCode ?? 0) >= 300 && (res.statusCode ?? 0) < 400 && location) {
        res.resume();
        res.destroy();
        if (hop >= maxRedirects) throw new Error(`more than ${maxRedirects} redirects`);
        url = new URL(location, url);
        continue;
      }
      try {
        return toResponse(res, method);
      } catch (error) {
        // A header no Response can hold: let go of the connection too.
        res.destroy();
        throw error;
      }
    }
  }) as typeof fetch;
}

/** The bot's fetch for outside addresses: public addresses only (see above). */
export const safeFetch = createSafeFetch();
