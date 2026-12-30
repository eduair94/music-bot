import { createServer, type Server } from "http";
import { AddressInfo, createServer as createTcpServer } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSafeFetch, isPublicAddress, safeFetch } from "../../utils/safeFetch";

describe("isPublicAddress", () => {
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "151.101.1.69", "2606:4700:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it("refuses loopback, private, link-local, CGNAT, ULA, mapped and translated addresses", () => {
    for (const ip of [
      "127.0.0.1", "127.8.8.8", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "100.127.197.46",
      "169.254.169.254", "0.0.0.0", "255.255.255.255", "224.0.0.1",
      "::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::7f00:1",
      "not an address"
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe("safeFetch", () => {
  let server: Server;
  let base: string;
  let hits = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits++;
      const url = new URL(req.url ?? "/", "http://x");
      const hop = Number(url.searchParams.get("hop") ?? 0);
      if (url.pathname === "/loop") {
        res.writeHead(302, { location: `/loop?hop=${hop + 1}` });
        return res.end();
      }
      if (url.pathname === "/to") {
        res.writeHead(301, { location: url.searchParams.get("where") ?? "/" });
        return res.end();
      }
      if (url.pathname === "/hops") {
        res.writeHead(hop < 3 ? 302 : 200, hop < 3 ? { location: `/hops?hop=${hop + 1}` } : { "content-type": "audio/mpeg", "x-hops": String(hop) });
        return res.end(hop < 3 ? "" : "audio");
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("private data");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // Only for testing the redirect rules against a local server.
  const anyAddress = createSafeFetch({ allowAddress: () => true });

  it("refuses an address on this machine or a private network, without connecting", async () => {
    const before = hits;
    await expect(safeFetch(`${base}/`)).rejects.toThrow(/private address/);
    await expect(safeFetch("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/private address/);
    await expect(safeFetch("http://[::1]:9/")).rejects.toThrow(/private address/);
    expect(hits).toBe(before);
  });

  it("refuses a name that resolves to a private address", async () => {
    const before = hits;
    await expect(safeFetch(`${base.replace("127.0.0.1", "localhost")}/`)).rejects.toThrow(/private address/);
    expect(hits).toBe(before);
  });

  it("follows a few redirects and answers like fetch", async () => {
    const response = await anyAddress(`${base}/hops`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-hops")).toBe("3");
    expect(await response.text()).toBe("audio");
  });

  it("refuses a redirect to a private address or to anything but http(s)", async () => {
    const onlyThisServer = createSafeFetch({ allowAddress: (ip) => ip === "127.0.0.1" });
    await expect(onlyThisServer(`${base}/to?where=${encodeURIComponent("http://169.254.169.254/")}`)).rejects.toThrow(/private address/);
    await expect(anyAddress(`${base}/to?where=${encodeURIComponent("file:///etc/passwd")}`)).rejects.toThrow(/file:/);
  });

  it("gives up on a redirect loop", async () => {
    await expect(anyAddress(`${base}/loop`)).rejects.toThrow(/redirects/);
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("hung up"));
    await expect(anyAddress(`${base}/hops?hop=3`, { signal: controller.signal })).rejects.toThrow();
  });
});

// 2026-12-30: every station of streamabc.net (bigFM, RADIO BOB, 90s90s, Klassik Radio…) ends its
// status line with a bare line feed. A new server's first song was one of them, and it failed.
describe("a server whose answer is not strict HTTP", () => {
  /** Answers every connection with these bytes; `connections` counts them. */
  async function answering(raw: string, run: (base: string, seen: { connections: number }) => Promise<void>) {
    const seen = { connections: 0 };
    const server = createTcpServer((socket) => {
      seen.connections++;
      socket.on("error", () => undefined);
      socket.once("data", () => socket.end(raw));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/live`, seen);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  const anyAddress = createSafeFetch({ allowAddress: () => true });
  const BARE_LF = "HTTP/1.1 200 OK\nContent-Type: audio/mpeg\r\nicy-metaint: 8192\r\n\r\naudio";

  it("is read all the same", () =>
    answering(BARE_LF, async (base) => {
      const response = await anyAddress(base);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("audio/mpeg");
      expect(response.headers.get("icy-metaint")).toBe("8192");
      expect(await response.text()).toBe("audio");
    }));

  it("still has its address checked", () =>
    answering(BARE_LF, async (base, seen) => {
      await expect(safeFetch(base)).rejects.toThrow(/private address/);
      expect(seen.connections).toBe(0);
    }));

  it("is asked once when the answer is fine, and fails after the second try when it is not HTTP at all", async () => {
    await answering(BARE_LF.replace("OK\n", "OK\r\n"), async (base, seen) => {
      expect(await (await anyAddress(base)).text()).toBe("audio");
      expect(seen.connections).toBe(1);
    });
    await answering("not a web server\r\n", async (base, seen) => {
      await expect(anyAddress(base)).rejects.toThrow(/Parse Error/);
      expect(seen.connections).toBe(2);
    });
  });
});
