import { describe, expect, it } from "vitest";
import { buildVisit, pageBucket, parseVisit } from "./visit";

const base = {
  pathname: "/es/commands",
  referrer: "https://www.google.com/search?q=bot",
  origin: "https://bypassmusicbot.com",
  visibleMs: 4_400,
  engaged: false,
  maxScroll: 12.6,
  width: 390,
  firstPage: true,
};

describe("buildVisit", () => {
  it("keeps the page without its language, the external referrer host and rounded numbers", () => {
    expect(buildVisit(base)).toEqual({ p: "/commands", l: "es", r: "google.com", d: 4, e: 0, s: 13, m: 1 });
  });

  it("drops the referrer after the first page and for our own pages", () => {
    expect(buildVisit({ ...base, firstPage: false }).r).toBe("");
    expect(buildVisit({ ...base, referrer: "https://bypassmusicbot.com/" }).r).toBe("");
  });

  it("reads an unprefixed path as English and caps long visits", () => {
    const v = buildVisit({ ...base, pathname: "/", visibleMs: 9e9, width: 1440, engaged: true });
    expect(v).toMatchObject({ p: "/", l: "en", d: 3600, e: 1, m: 0 });
  });
});

describe("parseVisit", () => {
  const ok = { p: "/commands", l: "pt-BR", r: "", d: 30, e: 1, s: 80, m: 0 };
  it("accepts a well-formed payload", () => {
    expect(parseVisit(ok)).toEqual(ok);
  });
  it("rejects bad paths, hosts, locales and out-of-range numbers", () => {
    expect(parseVisit({ ...ok, p: "commands" })).toBeNull();
    expect(parseVisit({ ...ok, p: "/x?y=<script>" })).toBeNull();
    expect(parseVisit({ ...ok, r: "evil host" })).toBeNull();
    expect(parseVisit({ ...ok, l: "spanish" })).toBeNull();
    expect(parseVisit({ ...ok, d: -1 })).toBeNull();
    expect(parseVisit({ ...ok, s: 101 })).toBeNull();
    expect(parseVisit(null)).toBeNull();
  });
});

describe("pageBucket", () => {
  it("collapses command pages and deep paths", () => {
    expect(pageBucket("/")).toBe("/");
    expect(pageBucket("/commands")).toBe("/commands");
    expect(pageBucket("/commands/play")).toBe("/commands/*");
    expect(pageBucket("/alternatives/jockie-music/extra")).toBe("/alternatives/jockie-music");
  });
});
