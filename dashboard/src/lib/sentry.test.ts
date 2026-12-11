import { describe, expect, it } from "vitest";
import { parseDsn, sentryLoaderUrl } from "./sentry";
import { buildEvent, parseStack } from "./sentry-server";

describe("parseDsn / sentryLoaderUrl", () => {
  it("splits a DSN and builds the loader URL from its public key", () => {
    const dsn = "https://0123456789abcdef0123456789abcdef@o1.ingest.us.sentry.io/42";
    expect(parseDsn(dsn)).toEqual({ publicKey: "0123456789abcdef0123456789abcdef", host: "o1.ingest.us.sentry.io", projectId: "42" });
    expect(sentryLoaderUrl(dsn)).toBe("https://js.sentry-cdn.com/0123456789abcdef0123456789abcdef.min.js");
  });
  it("turns reporting off for an empty or malformed DSN", () => {
    expect(sentryLoaderUrl("")).toBeNull();
    expect(parseDsn("http://key@host/1")).toBeNull();
  });
});

describe("server events", () => {
  it("parses V8 frames oldest first and marks app code", () => {
    const frames = parseStack("Error: x\n    at inner (/app/.next/server/chunk.js:10:5)\n    at outer (/app/node_modules/next/dist/x.js:3:1)");
    expect(frames).toEqual([
      { function: "outer", filename: "/app/node_modules/next/dist/x.js", lineno: 3, colno: 1, in_app: false },
      { function: "inner", filename: "/app/.next/server/chunk.js", lineno: 10, colno: 5, in_app: true },
    ]);
  });
  it("never sends the query string", () => {
    const event = buildEvent(new Error("boom"), { path: "/api/auth/callback/discord?code=SECRET", method: "GET" });
    expect(JSON.stringify(event)).not.toContain("SECRET");
    expect(event.exception.values[0]).toMatchObject({ type: "Error", value: "boom" });
  });
});
