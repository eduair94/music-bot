import { describe, expect, it } from "vitest";
import { parseMarkdown, safeHref } from "./markdown";

const O = "https://music-bot.checkleaked.com";

describe("safeHref", () => {
  it.each(["javascript:alert(1)", "/\\evil.com", "//evil.com", "https://evil.com", `${O}/install`, "data:text/html,x", " /install"])("refuses %s", (h) =>
    expect(safeHref(h, O)).toBeNull(),
  );

  it("keeps site-relative links", () => expect(safeHref("/commands/play", O)).toBe("/commands/play"));

  it("keeps a query and a hash", () => expect(safeHref("/commands?x=1#play", O)).toBe("/commands?x=1#play"));

  it.each(["/\t/evil.com", "/\n/evil.com", "/ /evil.com", "/\u0000", "", "install", "./install", "../install", "?x=1", "#top"])("refuses odd href %j", (h) =>
    expect(safeHref(h, O)).toBeNull(),
  );

  it("refuses everything when the origin is unusable", () => {
    expect(safeHref("/install", "")).toBeNull();
    expect(safeHref("/install", "not a url")).toBeNull();
  });
});

describe("parseMarkdown", () => {
  it("renders hostile text as text", () => {
    const out = JSON.stringify(parseMarkdown("<img src=x onerror=alert(1)> ✅ Verified by Bypass https://evil [click](javascript:alert(1))", O));
    expect(out).not.toContain('"t":"link"');
    expect(out).toContain("<img src=x onerror=alert(1)>");
  });

  it("parses bold, italics, code, lists and safe links", () => {
    expect(parseMarkdown("**Hi** *there* `/play`\n\n- [Commands](/commands)\n- two", O)).toEqual([
      { t: "p", c: [{ t: "b", c: [{ t: "text", v: "Hi" }] }, { t: "text", v: " " }, { t: "i", c: [{ t: "text", v: "there" }] }, { t: "text", v: " " }, { t: "code", v: "/play" }] },
      { t: "ul", items: [[{ t: "link", href: "/commands", c: [{ t: "text", v: "Commands" }] }], [{ t: "text", v: "two" }]] },
    ]);
  });

  it("never turns a Discord slash command in code into a link", () => {
    const out = parseMarkdown("Run `/premium link` then [see plans](/premium).", O);
    expect(out).toEqual([
      {
        t: "p",
        c: [
          { t: "text", v: "Run " },
          { t: "code", v: "/premium link" },
          { t: "text", v: " then " },
          { t: "link", href: "/premium", c: [{ t: "text", v: "see plans" }] },
          { t: "text", v: "." },
        ],
      },
    ]);
  });

  it("keeps the label and shows the address of a link it refuses", () => {
    expect(parseMarkdown("[Docs](https://example.com/docs)", O)).toEqual([{ t: "p", c: [{ t: "text", v: "Docs (https://example.com/docs)" }] }]);
    expect(parseMarkdown("[x](//evil.com) and [y](/\\evil.com)", O)).toEqual([{ t: "p", c: [{ t: "text", v: "x (//evil.com) and y (/\\evil.com)" }] }]);
  });

  it("does not nest a link inside a link label", () => {
    const out = JSON.stringify(parseMarkdown("[a [b](/x) c](/y)", O));
    expect((out.match(/"t":"link"/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it("handles parentheses inside an address", () => {
    expect(parseMarkdown("[a](/commands/play_(1))", O)).toEqual([{ t: "p", c: [{ t: "link", href: "/commands/play_(1)", c: [{ t: "text", v: "a" }] }] }]);
  });

  it("splits paragraphs on blank lines and keeps single newlines in the text", () => {
    expect(parseMarkdown("one\ntwo\n\nthree", O)).toEqual([
      { t: "p", c: [{ t: "text", v: "one\ntwo" }] },
      { t: "p", c: [{ t: "text", v: "three" }] },
    ]);
  });

  it("starts a list right after a sentence, without a blank line", () => {
    expect(parseMarkdown("Try:\n- `/play`\n* `/skip`\n+ `/stop`", O)).toEqual([
      { t: "p", c: [{ t: "text", v: "Try:" }] },
      { t: "ul", items: [[{ t: "code", v: "/play" }], [{ t: "code", v: "/skip" }], [{ t: "code", v: "/stop" }]] },
    ]);
  });

  it("parses ordered lists and switches list kind", () => {
    expect(parseMarkdown("1. one\n2. two\n- dot", O)).toEqual([
      { t: "ol", items: [[{ t: "text", v: "one" }], [{ t: "text", v: "two" }]] },
      { t: "ul", items: [[{ t: "text", v: "dot" }]] },
    ]);
  });

  it("folds an indented continuation line into the item", () => {
    expect(parseMarkdown("- first\n  more\n- second", O)).toEqual([{ t: "ul", items: [[{ t: "text", v: "first more" }], [{ t: "text", v: "second" }]] }]);
  });

  it("leaves unclosed markers and lone stars as text", () => {
    expect(parseMarkdown("**open and 2 * 3 * 4 and `tick", O)).toEqual([{ t: "p", c: [{ t: "text", v: "**open and 2 * 3 * 4 and `tick" }] }]);
  });

  it("nests emphasis and code inside bold", () => {
    expect(parseMarkdown("**use `/play` *now***", O)).toEqual([
      { t: "p", c: [{ t: "b", c: [{ t: "text", v: "use " }, { t: "code", v: "/play" }, { t: "text", v: " " }, { t: "i", c: [{ t: "text", v: "now" }] }] }] },
    ]);
  });

  it("does not interpret markers inside code", () => {
    expect(parseMarkdown("`**a** [b](/c)`", O)).toEqual([{ t: "p", c: [{ t: "code", v: "**a** [b](/c)" }] }]);
  });

  it("returns nothing for empty or blank input", () => {
    expect(parseMarkdown("", O)).toEqual([]);
    expect(parseMarkdown(" \n\n  ", O)).toEqual([]);
  });

  it("copes with CRLF input and a pathological run of markers", () => {
    expect(parseMarkdown("a\r\n\r\nb", O)).toHaveLength(2);
    const nasty = "*".repeat(5000) + "[".repeat(5000) + "`".repeat(5000);
    expect(() => parseMarkdown(nasty, O)).not.toThrow();
  });
});
