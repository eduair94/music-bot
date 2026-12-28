import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepStatic } from "../../scripts/keep-static.mjs";

const DAY = 86_400_000;
const START = Date.parse("2026-12-28T12:00:00Z");

let root: string;
let keepDir: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "keep-static-"));
  keepDir = path.join(root, "volume");
  fs.mkdirSync(keepDir);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** A container of one build: its own `.next`, the shared volume. */
function container(name: string, files: Record<string, string>) {
  const next = path.join(root, name);
  const staticDir = path.join(next, "static");
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(staticDir, file)), { recursive: true });
    fs.writeFileSync(path.join(staticDir, file), text);
  }
  return {
    start: (now: number) => keepStatic({ staticDir, keepDir, buildList: path.join(next, "static-build.json"), now }),
    serves: (file: string) => (fs.existsSync(path.join(staticDir, file)) ? fs.readFileSync(path.join(staticDir, file), "utf8") : null),
  };
}

describe("keep-static", () => {
  it("serves the previous build's files after a deploy", () => {
    container("a", { "css/old.css": "old", "chunks/app/[locale]/page-1.js": "one", "chunks/same.js": "same" }).start(START);
    const b = container("b", { "css/new.css": "new", "chunks/same.js": "same" });

    expect(b.start(START + DAY)).toEqual({ current: 2, restored: 2, dropped: 0 });
    expect(b.serves("css/old.css")).toBe("old");
    expect(b.serves("chunks/app/[locale]/page-1.js")).toBe("one");
    expect(b.serves("css/new.css")).toBe("new");
  });

  it("counts the week from when a build stopped being served, not from its deploy", () => {
    container("a", { "css/a.css": "a" }).start(START);
    // Build a ran for a month.
    const b = container("b", { "css/b.css": "b" });
    b.start(START + 30 * DAY);
    expect(b.serves("css/a.css")).toBe("a");

    const c = container("c", { "css/c.css": "c" });
    expect(c.start(START + 38 * DAY)).toEqual({ current: 1, restored: 1, dropped: 1 });
    expect(c.serves("css/a.css")).toBeNull();
    expect(c.serves("css/b.css")).toBe("b");
  });

  it("does not take restored files for the build's own after a restart", () => {
    container("a", { "css/a.css": "a" }).start(START);
    const b = container("b", { "css/b.css": "b" });
    b.start(START + DAY);
    expect(b.start(START + 5 * DAY)).toEqual({ current: 1, restored: 0, dropped: 0 });

    const c = container("c", { "css/c.css": "c" });
    c.start(START + 9 * DAY);
    expect(c.serves("css/a.css")).toBeNull();
    expect(c.serves("css/b.css")).toBe("b");
  });

  it("drops a copy that was cut short instead of serving it", () => {
    fs.mkdirSync(path.join(keepDir, "files", "css"), { recursive: true });
    fs.writeFileSync(path.join(keepDir, "files", "css", "half.css.partial"), "ha");
    const a = container("a", { "css/a.css": "a" });
    expect(a.start(Date.now())).toEqual({ current: 1, restored: 0, dropped: 1 });
    expect(a.serves("css/half.css.partial")).toBeNull();
  });

  it("does nothing without a volume", () => {
    fs.rmdirSync(keepDir);
    const a = container("a", { "css/a.css": "a" });
    expect(a.start(START)).toBeNull();
    expect(fs.existsSync(keepDir)).toBe(false);
  });
});
