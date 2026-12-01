import { describe, expect, it } from "vitest";
import { parseMarkdown, safeHref, type MdInline } from "./markdown";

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

  describe("loose and nested lists", () => {
    const texts = (items: MdInline[][]) => items.map((item) => item.map((n) => (n.t === "text" ? n.v : "")).join(""));

    it("keeps blank lines between numbered items in one list, so the numbering carries on", () => {
      const out = parseMarkdown("1. A\n\n2. B\n\n3. C", O);
      expect(out).toHaveLength(1);
      expect(out[0]).toEqual({ t: "ol", items: [[{ t: "text", v: "A" }], [{ t: "text", v: "B" }], [{ t: "text", v: "C" }]] });
    });

    it("folds an indented bullet under a numbered step into that step instead of splitting the list", () => {
      const out = parseMarkdown("1. step\n  - sub\n2. next", O);
      expect(out).toHaveLength(1);
      expect(out[0].t).toBe("ol");
      const items = (out[0] as { items: MdInline[][] }).items;
      expect(items).toHaveLength(2);
      expect(texts(items)[0]).toContain("sub");
      expect(texts(items)[0]).toContain("step");
      expect(texts(items)[1]).toBe("next");
    });

    it("keeps one bullet list across a blank line", () => {
      const out = parseMarkdown("- a\n\n- b", O);
      expect(out).toEqual([{ t: "ul", items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] }]);
    });

    it("ends the list at a blank line followed by a paragraph", () => {
      expect(parseMarkdown("1. a\n\ntext", O)).toEqual([
        { t: "ol", items: [[{ t: "text", v: "a" }]] },
        { t: "p", c: [{ t: "text", v: "text" }] },
      ]);
    });

    it("ends the list at a blank line followed by an item of the other kind at column 0", () => {
      expect(parseMarkdown("1. a\n\n- b", O)).toEqual([
        { t: "ol", items: [[{ t: "text", v: "a" }]] },
        { t: "ul", items: [[{ t: "text", v: "b" }]] },
      ]);
    });

    it("joins several indented items, with any marker and any depth, into the step above", () => {
      const out = parseMarkdown("1. Open the menu:\n   - Settings\n   * Sound\n     1. Volume\n2. Done", O);
      expect(out).toHaveLength(1);
      const items = (out[0] as { items: MdInline[][] }).items;
      expect(texts(items)).toEqual(["Open the menu: Settings; Sound; Volume", "Done"]);
    });

    it("joins an indented item that follows a blank line to the item above", () => {
      const out = parseMarkdown("1. step\n\n  - sub\n\n2. next", O);
      expect(out).toHaveLength(1);
      expect((out[0] as { items: MdInline[][] }).items).toHaveLength(2);
    });

    it("keeps inline formatting inside a folded sub-item", () => {
      const out = parseMarkdown("1. step\n  - run `/play`\n2. next", O);
      const first = (out[0] as { items: MdInline[][] }).items[0];
      expect(first.some((n) => n.t === "code" && n.v === "/play")).toBe(true);
    });

    it("still starts a list from an indented item when no list is open", () => {
      expect(parseMarkdown("Intro\n  - a\n  - b", O)).toEqual([
        { t: "p", c: [{ t: "text", v: "Intro" }] },
        { t: "ul", items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] },
      ]);
    });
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
