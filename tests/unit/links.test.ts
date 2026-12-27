import { describe, expect, it } from "vitest";
import { BOT_APPLICATION_ID, botInviteUrl, FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL, siteInviteUrl, SUPPORT_INVITE_URL } from "../../shared/links";

describe("public links", () => {
  it("points at a support invite that is not the expired one", () => {
    expect(SUPPORT_INVITE_URL).toMatch(/^https:\/\/discord\.gg\/[A-Za-z0-9]+$/);
    expect(SUPPORT_INVITE_URL).not.toContain("5w6PErKpyK");
  });

  it("states the Patreon campaign and the Founder offer", () => {
    expect(PATREON_URL).toBe("https://www.patreon.com/c/u36360623");
    expect(FOUNDER_PRICE_USD).toBe(3);
    expect(FOUNDER_SPOTS).toBe(50);
  });

  it("brings people who add the public bot from the site back to the next steps", () => {
    const url = new URL(siteInviteUrl(BOT_APPLICATION_ID));
    expect(url.searchParams.get("redirect_uri")).toBe("https://bypassmusicbot.com/invite/added");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("bot applications.commands");
    expect(url.searchParams.get("permissions")).toBe(new URL(botInviteUrl()).searchParams.get("permissions"));
  });

  it("asks Discord for no return address with an application that has none registered", () => {
    expect(siteInviteUrl("123")).toBe(botInviteUrl("123"));
  });
});
