import { describe, expect, it } from "vitest";
import { httpsRedirectUrl } from "./https-redirect";

const at = (url: string, headers: Record<string, string>) => httpsRedirectUrl(new URL(url), new Headers(headers));

describe("httpsRedirectUrl", () => {
  it("sends a plain-http visit through Cloudflare to https, keeping path and query", () => {
    // 2026-12-21: http://bypassmusicbot.com/ answered 200 (Clarity sessions on http on 12-19 and 12-20).
    expect(at("http://bypassmusicbot.com/es/commands?utm_source=x", { "cf-visitor": '{"scheme":"http"}' })).toBe(
      "https://bypassmusicbot.com/es/commands?utm_source=x",
    );
    // The tunnel reaches the app on its own port: the visitor's URL has none.
    expect(at("http://bypassmusicbot.com:3000/", { "cf-visitor": '{"scheme":"http"}' })).toBe("https://bypassmusicbot.com/");
  });

  it("leaves https visits alone, even though the tunnel speaks http", () => {
    expect(at("http://bypassmusicbot.com/", { "cf-visitor": '{"scheme":"https"}', "x-forwarded-proto": "http" })).toBeNull();
  });

  it("trusts only CF-Visitor, never X-Forwarded-Proto alone", () => {
    expect(at("http://bypassmusicbot.com/", { "x-forwarded-proto": "http" })).toBeNull();
    expect(at("http://bypassmusicbot.com/", { "cf-visitor": "{" })).toBeNull();
    expect(at("http://bypassmusicbot.com/", {})).toBeNull();
  });

  it("takes the host the visitor used, not the app server's own", () => {
    expect(at("http://0.0.0.0:3000/es?x=1", { host: "bypassmusicbot.com", "cf-visitor": '{"scheme":"http"}' })).toBe(
      "https://bypassmusicbot.com/es?x=1",
    );
    expect(at("http://localhost:3000/", { "x-forwarded-host": "bypassmusicbot.com", "cf-visitor": '{"scheme":"http"}' })).toBe("https://bypassmusicbot.com/");
  });

  it("never redirects local dev or direct-IP requests", () => {
    for (const url of ["http://localhost:3000/", "http://127.0.0.1:3000/es", "http://83.147.54.179:3000/", "http://app.localhost/"]) {
      expect(at(url, { "cf-visitor": '{"scheme":"http"}' })).toBeNull();
    }
  });
});
