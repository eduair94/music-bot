/**
 * A small, safe Markdown subset for assistant answers: paragraphs, bullet and
 * numbered lists, **bold**, *italics*, `code` and links.
 *
 * Everything the visitor or a track title can influence ends up as plain
 * text nodes; the renderer turns nodes into React elements, so nothing is
 * ever parsed as HTML. A link becomes an anchor only when `safeHref` says so
 * (a site-relative path on this origin); any other address is shown as text.
 *
 * Pure: no DOM, no `@/` imports.
 */

export type MdInline =
  | { t: "text"; v: string }
  | { t: "b" | "i"; c: MdInline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: MdInline[] };

export type MdBlock = { t: "p"; c: MdInline[] } | { t: "ul" | "ol"; items: MdInline[][] };

/** Whitespace and control characters never belong in an address; the URL parser would silently drop some of them. */
function hasUnsafeChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 32 || (c >= 127 && c <= 159)) return true;
  }
  return false;
}

/** Starts with one slash and not `//` or `/\`: a path on this site, never a scheme-relative address. */
const SITE_PATH = /^\/(?![\/\\])/;

/**
 * The href itself when it is a path on `origin`, otherwise null.
 * Both checks must pass: the pattern, then the URL parser's own view of the origin.
 */
export function safeHref(href: string, origin: string): string | null {
  if (typeof href !== "string" || hasUnsafeChar(href) || !SITE_PATH.test(href)) return null;
  try {
    return new URL(href, origin).origin === origin ? href : null;
  } catch {
    return null;
  }
}

/** Emphasis and links nest at most this deep; anything deeper is text. */
const MAX_DEPTH = 4;

/** Characters a backslash may escape. */
const ESCAPABLE = new Set(["\\", "`", "*", "[", "]"]);

function append(out: MdInline[], node: MdInline): void {
  const last = out[out.length - 1];
  if (node.t === "text") {
    if (node.v === "") return;
    if (last?.t === "text") {
      out[out.length - 1] = { t: "text", v: last.v + node.v };
      return;
    }
  }
  out.push(node);
}

const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

/** Index of the closing `**` for a bold run opened before `from`, or -1. Skips code spans. */
function findBoldClose(src: string, from: number): number {
  for (let j = from; j < src.length - 1; j++) {
    if (src[j] === "`") {
      const end = src.indexOf("`", j + 1);
      if (end === -1) continue;
      j = end;
      continue;
    }
    if (src[j] === "*" && src[j + 1] === "*") {
      let end = j;
      // `***x***`: close with the last two stars of the run so the inner star stays for the italics.
      while (src[end + 2] === "*") end++;
      return !isSpace(src[end - 1]) ? end : -1;
    }
  }
  return -1;
}

/** Index of the closing single `*` for an italic run opened before `from`, or -1. Skips code spans and `**` pairs. */
function findItalicClose(src: string, from: number): number {
  for (let j = from; j < src.length; j++) {
    if (src[j] === "`") {
      const end = src.indexOf("`", j + 1);
      if (end === -1) continue;
      j = end;
      continue;
    }
    if (src[j] !== "*") continue;
    if (src[j + 1] === "*") {
      j++;
      continue;
    }
    if (!isSpace(src[j - 1])) return j;
  }
  return -1;
}

/** Longest label and address worth treating as a link; keeps a hostile run of brackets linear. */
const MAX_LABEL = 300;
const MAX_HREF = 500;

/** `[label](address)` starting at `open`: where the label ends and the address ends, or null when it is not a link. */
function matchLink(src: string, open: number): { labelEnd: number; hrefEnd: number } | null {
  let depth = 0;
  let labelEnd = -1;
  for (let j = open; j < Math.min(src.length, open + MAX_LABEL); j++) {
    const ch = src[j];
    if (ch === "\\") {
      j++;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]" && --depth === 0) {
      labelEnd = j;
      break;
    }
  }
  if (labelEnd === -1 || labelEnd === open + 1 || src[labelEnd + 1] !== "(") return null;

  let paren = 0;
  for (let j = labelEnd + 1; j < Math.min(src.length, labelEnd + 1 + MAX_HREF); j++) {
    const ch = src[j];
    if (/\s/.test(ch)) return null;
    if (ch === "(") paren++;
    else if (ch === ")" && --paren === 0) return j > labelEnd + 2 ? { labelEnd, hrefEnd: j } : null;
  }
  return null;
}

function parseInline(src: string, origin: string, depth: number, inLink: boolean): MdInline[] {
  const out: MdInline[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    if (ch === "\\" && i + 1 < src.length && ESCAPABLE.has(src[i + 1])) {
      append(out, { t: "text", v: src[i + 1] });
      i += 2;
      continue;
    }

    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        append(out, { t: "code", v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (depth < MAX_DEPTH && ch === "*" && src[i + 1] === "*" && !isSpace(src[i + 2])) {
      const end = findBoldClose(src, i + 2);
      if (end > i + 2) {
        append(out, { t: "b", c: parseInline(src.slice(i + 2, end), origin, depth + 1, inLink) });
        i = end + 2;
        continue;
      }
    }

    if (depth < MAX_DEPTH && ch === "*" && src[i + 1] !== "*" && !isSpace(src[i + 1])) {
      const end = findItalicClose(src, i + 1);
      if (end > i + 1) {
        append(out, { t: "i", c: parseInline(src.slice(i + 1, end), origin, depth + 1, inLink) });
        i = end + 1;
        continue;
      }
    }

    if (depth < MAX_DEPTH && ch === "[") {
      const m = matchLink(src, i);
      if (m) {
        const label = src.slice(i + 1, m.labelEnd);
        const href = src.slice(m.labelEnd + 2, m.hrefEnd);
        const safe = inLink ? null : safeHref(href, origin);
        if (safe) {
          append(out, { t: "link", href: safe, c: parseInline(label, origin, depth + 1, true) });
        } else {
          // Not ours to link: keep the words and show where it pointed, as plain text.
          for (const node of parseInline(label, origin, depth + 1, true)) append(out, node);
          append(out, { t: "text", v: ` (${href})` });
        }
        i = m.hrefEnd + 1;
        continue;
      }
    }

    append(out, { t: "text", v: ch });
    i++;
  }
  return out;
}

const BULLET = /^\s*[-*+]\s+(\S.*)$/;
const NUMBERED = /^\s*\d{1,9}[.)]\s+(\S.*)$/;
/** Width of a line's leading whitespace, a tab counting as four spaces. */
function indentOf(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code === 32) width += 1;
    else if (code === 9) width += 4;
    else break;
  }
  return width;
}

export function parseMarkdown(src: string, origin: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  let paragraph: string[] = [];
  /** `base` is the indent of the list's first item; what sits deeper belongs to an item, not to the list. */
  let list: { t: "ul" | "ol"; base: number; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ t: "p", c: parseInline(paragraph.join("\n"), origin, 0, false) });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ t: list.t, items: list.items.map((item) => parseInline(item, origin, 0, false)) });
    list = null;
  };

  for (const line of String(src).replace(/\r\n?/g, "\n").split("\n")) {
    if (line.trim() === "") {
      // A blank line ends a paragraph, but not a list: the next line decides (a loose list keeps its numbering).
      flushParagraph();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    const indent = indentOf(line);

    // Under an open list, a sub-item (two or more spaces deeper than the list, any marker) or an indented
    // line of text belongs to the item above. The types have no nesting, so its words are folded into that item.
    if (list && (item ? indent >= list.base + 2 : indent > list.base)) {
      const last = list.items.length - 1;
      const text = (item ? item[1] : line).trim();
      const joint = item && !/[:;.,!?]$/.test(list.items[last]) ? "; " : " ";
      list.items[last] += joint + text;
      continue;
    }
    if (item) {
      flushParagraph();
      const kind = bullet ? "ul" : "ol";
      if (list && list.t !== kind) flushList();
      list ??= { t: kind, base: indent, items: [] };
      list.items.push(item[1].trim());
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}
