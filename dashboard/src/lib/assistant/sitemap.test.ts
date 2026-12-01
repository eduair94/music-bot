import { describe, expect, it } from "vitest";
import { GUILD_SUBPAGES, PUBLIC_PATHS, SIGNED_IN_PATHS, checkNavigatePath, guildIdFromPath, siteMapText } from "./sitemap";

const slugs = new Set(["play", "skip"]);
const G = "123456789012345678";

describe("checkNavigatePath", () => {
  it.each([
    ["/", { ok: true, path: "/", needsSignIn: false }],
    ["/commands/play", { ok: true, path: "/commands/play", needsSignIn: false }],
    [`/servers/${G}/settings/`, { ok: true, path: `/servers/${G}/settings`, needsSignIn: true, guildId: G }],
    ["/dashboard", { ok: true, path: "/dashboard", needsSignIn: true }],
    ["  /compare/  ", { ok: true, path: "/compare", needsSignIn: false }],
    [`/servers/${G}`, { ok: true, path: `/servers/${G}`, needsSignIn: true, guildId: G }],
    ["/servers", { ok: true, path: "/servers", needsSignIn: true }],
  ])("allows %s", (raw, expected) => expect(checkNavigatePath(raw, slugs)).toEqual(expected));

  it.each([
    "/admin",
    "/insights",
    "/api/assistant/chat",
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "/commands?x=1",
    "/commands#a",
    "/COMMANDS",
    "/../admin",
    "/commands/nope",
    "/my-bots",
    `/servers/${G}/fleet`,
    "/servers/abc",
    "",
    "commands",
    "/commands//",
    `/servers/${G}/player/extra`,
  ])("refuses %s", (raw) => expect(checkNavigatePath(raw, slugs)).toEqual({ ok: false, reason: "not_allowed" }));

  it("allows every listed path", () => {
    for (const p of PUBLIC_PATHS) expect(checkNavigatePath(p, slugs)).toMatchObject({ ok: true, needsSignIn: false });
    for (const p of SIGNED_IN_PATHS) expect(checkNavigatePath(p, slugs)).toMatchObject({ ok: true, needsSignIn: true });
    for (const sub of GUILD_SUBPAGES) {
      expect(checkNavigatePath(`/servers/${G}${sub}`, slugs)).toMatchObject({ ok: true, needsSignIn: true, guildId: G });
    }
  });
});

describe("guildIdFromPath", () => {
  it("reads the server id from a guild page", () => {
    expect(guildIdFromPath(`/servers/${G}`)).toBe(G);
    expect(guildIdFromPath(`/servers/${G}/player`)).toBe(G);
  });

  it("returns null elsewhere", () => {
    expect(guildIdFromPath("/servers")).toBeNull();
    expect(guildIdFromPath("/servers/abc/player")).toBeNull();
    expect(guildIdFromPath(`/servers/${G}0000`)).toBeNull();
    expect(guildIdFromPath(`/x/servers/${G}`)).toBeNull();
    expect(guildIdFromPath("/")).toBeNull();
  });
});

describe("siteMapText", () => {
  it("lists every allowed page and no forbidden one", () => {
    const text = siteMapText();
    for (const p of [...PUBLIC_PATHS, ...SIGNED_IN_PATHS]) expect(text).toContain(p);
    expect(text).toContain("/commands/play");
    expect(text).toContain("/servers/<id>/settings");
    expect(text).not.toMatch(/\/admin|\/insights|\/api\/|\/my-bots|https?:/);
  });

  it("is stable", () => {
    expect(siteMapText()).toBe(siteMapText());
  });
});
