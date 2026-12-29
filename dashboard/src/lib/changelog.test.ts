import { describe, expect, it } from "vitest";
import { CHANGELOG } from "../../../shared/changelog";
import { UPDATES } from "../data/updates";
import { changelogDays, inlineParts } from "./changelog";

describe("the list of improvements", () => {
  it("has a unique id, a real date and a short plain line in every entry", () => {
    expect(new Set(UPDATES.map((u) => u.id)).size).toBe(UPDATES.length);
    for (const u of UPDATES) {
      expect(u.id, u.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(new Date(`${u.date}T00:00:00Z`).toISOString().slice(0, 10), u.id).toBe(u.date);
      expect(["new", "fix", "better"], u.id).toContain(u.kind);
      expect(u.text.trim(), u.id).toBe(u.text);
      expect(u.text.length, u.id).toBeGreaterThan(10);
      expect(u.text.length, u.id).toBeLessThanOrEqual(240);
      expect(u.text, u.id).not.toMatch(/[\n@<>]/);
    }
  });

  it("is kept newest first", () => {
    const dates = UPDATES.map((u) => u.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe("changelogDays", () => {
  const release = (version: string, date: string) => ({ version, date, title: version, items: [] });
  const update = (id: string, date: string) => ({ id, date, kind: "fix" as const, text: id });

  it("puts releases and improvements of a day together, newest day first", () => {
    const days = changelogDays(
      [release("1.0.0", "2026-12-01"), release("1.1.0", "2026-12-03"), release("1.2.0", "2026-12-03")],
      [update("b", "2026-12-04"), update("a", "2026-12-03")],
    );
    expect(days.map((d) => d.date)).toEqual(["2026-12-04", "2026-12-03", "2026-12-01"]);
    expect(days[1].releases.map((r) => r.version)).toEqual(["1.2.0", "1.1.0"]);
    expect(days[1].updates.map((u) => u.id)).toEqual(["a"]);
  });

  it("loses nothing of the real lists", () => {
    const days = changelogDays(CHANGELOG, UPDATES);
    expect(days.flatMap((d) => d.releases)).toHaveLength(CHANGELOG.length);
    expect(days.flatMap((d) => d.updates)).toHaveLength(UPDATES.length);
  });
});

describe("inlineParts", () => {
  it("reads bold, code and code inside bold", () => {
    expect(inlineParts("**`/pass` now** with `/play`.")).toEqual([
      { text: "/pass", bold: true, code: true },
      { text: " now", bold: true, code: false },
      { text: " with ", bold: false, code: false },
      { text: "/play", bold: false, code: true },
      { text: ".", bold: false, code: false },
    ]);
  });

  it("leaves unpaired marks as written", () => {
    expect(inlineParts("2 ** 3 and a ` tick")).toEqual([{ text: "2 ** 3 and a ` tick", bold: false, code: false }]);
  });
});
