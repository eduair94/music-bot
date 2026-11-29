import { describe, expect, it } from "vitest";
import { purgeRequest } from "./cdn-purge";

describe("purgeRequest", () => {
  it("does nothing without a token or zone", () => {
    expect(purgeRequest({})).toBeNull();
    expect(purgeRequest({ CLOUDFLARE_PURGE_TOKEN: "t" })).toBeNull();
    expect(purgeRequest({ CLOUDFLARE_ZONE_ID: "z" })).toBeNull();
    expect(purgeRequest({ CLOUDFLARE_PURGE_TOKEN: "  ", CLOUDFLARE_ZONE_ID: "z" })).toBeNull();
  });

  it("purges the site host on the zone with the bearer token", () => {
    const req = purgeRequest({ CLOUDFLARE_PURGE_TOKEN: "tok", CLOUDFLARE_ZONE_ID: "zone1" });
    expect(req?.url).toBe("https://api.cloudflare.com/client/v4/zones/zone1/purge_cache");
    expect(req?.init.method).toBe("POST");
    expect((req?.init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(String(req?.init.body))).toEqual({ hosts: ["music-bot.checkleaked.com"] });
  });

  it("honours a host override", () => {
    const req = purgeRequest({ CLOUDFLARE_PURGE_TOKEN: "tok", CLOUDFLARE_ZONE_ID: "z", CLOUDFLARE_PURGE_HOST: "staging.example.com" });
    expect(JSON.parse(String(req?.init.body))).toEqual({ hosts: ["staging.example.com"] });
  });
});
