import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../../../locales/en.json";
import { BUILTIN_PERSONAS } from "../../../../modules/characters/data/personas";
import { builtinCharacters, characterChoices, pickCharacter } from "../../../../modules/characters/services/catalog";
import { type CharacterProfile, isSingleEmoji, validateCharacter } from "../../../../modules/characters/services/logic";

const MODULE_DIR = join(__dirname, "../../../../modules/characters");

function custom(name: string, key: string): CharacterProfile {
  return { key, name, emoji: "🎭", color: 0, description: "custom one", persona: "p", builtin: false, createdBy: "1" };
}

describe("built-in characters", () => {
  it("have unique ids and names that would pass as custom characters", () => {
    expect(new Set(BUILTIN_PERSONAS.map((p) => p.id)).size).toBe(BUILTIN_PERSONAS.length);
    for (const p of BUILTIN_PERSONAS) {
      const check = validateCharacter({ name: p.name, emoji: p.emoji, description: "a description", persona: p.persona });
      expect(check.ok, p.name).toBe(true);
      expect(isSingleEmoji(p.emoji), p.emoji).toBe(true);
      expect(p.persona.length).toBeLessThanOrEqual(1000);
    }
  });

  it("each have a short description in the catalog", () => {
    for (const c of builtinCharacters()) {
      expect(c.description, c.key).not.toBe(`characters.builtin.${c.key}`);
      // "emoji name · description" is an autocomplete choice name: 100 characters at most.
      expect(`${c.emoji} ${c.name} · ${c.description}`.length, c.key).toBeLessThanOrEqual(100);
    }
  });
});

describe("finding a character", () => {
  const characters = [...builtinCharacters(), custom("Ziggy Starlight", "x-ziggy-starlight")];

  it("by the key autocomplete sends, or by a typed name", () => {
    expect(pickCharacter(characters, "lofi")?.name).toBe("Luna");
    expect(pickCharacter(characters, "dj voltage")?.key).toBe("hype");
    expect(pickCharacter(characters, "x-ziggy-starlight")?.name).toBe("Ziggy Starlight");
    expect(pickCharacter(characters, "Ziggy  Starlight!")?.key).toBe("x-ziggy-starlight");
    expect(pickCharacter(characters, "nobody")).toBeNull();
    expect(pickCharacter(characters, "  ")).toBeNull();
  });

  it("offers at most 25 choices, filtered by what was typed", () => {
    const many = [...characters, ...Array.from({ length: 40 }, (_, i) => custom(`Extra ${i}`, `x-extra-${i}`))];
    expect(characterChoices(many, "")).toHaveLength(25);
    expect(characterChoices(characters, "vinyl").map((c) => c.value)).toEqual(["critic"]);
    expect(characterChoices(characters, "", true).map((c) => c.value)).toEqual(["x-ziggy-starlight"]);
  });
});

/** Every "characters.…" key the module's source names literally. */
function literalKeys(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.name.endsWith(".ts")) files.push(join(dir, entry.name));
    }
  };
  walk(MODULE_DIR);
  return files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/["`](characters\.[a-zA-Z_.]+[a-zA-Z_])["`]/g)].map((m) => m[1]));
}

function lookup(key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
}

describe("the module's copy", () => {
  it("has every key the source names", () => {
    const keys = literalKeys();
    expect(keys.length).toBeGreaterThan(40);
    expect(keys.filter((key) => typeof lookup(key) !== "string")).toEqual([]);
  });

  it("has every key built from data (styles, sizes, reviews, problems, quotas)", () => {
    const dynamic = [
      ...["album", "poster", "photo", "illustration", "anime", "pixel", "watercolor", "neon"].map((s) => `characters.imagine.styles.${s}`),
      ...["square", "portrait", "landscape"].map((s) => `characters.imagine.sizes.${s}`),
      ...["real_person", "sexual", "hate", "harassment", "dangerous"].map((v) => `characters.review.${v}`),
      ...["limit", "taken", "missing"].map((r) => `characters.manage.${r}`),
      ...["chat", "image"].map((k) => `characters.quota.what.${k}`),
      ...["name", "description", "persona", "emoji", "color"].flatMap((f) =>
        ["label", "description", "placeholder"].map((p) => `characters.form.${f}.${p}`)
      ),
      "characters.form.problems.name.length",
      "characters.form.problems.name.characters",
      "characters.form.problems.name.reserved",
      "characters.form.problems.emoji.invalid",
      "characters.form.problems.color.invalid",
      "characters.form.problems.description.length",
      "characters.form.problems.persona.length",
      "modules.characters.name",
      "modules.characters.description"
    ];
    expect(dynamic.filter((key) => typeof lookup(key) !== "string")).toEqual([]);
  });

  it("keeps command and option descriptions within Discord's 100 characters", () => {
    const descriptions = literalKeys().filter((key) => /(description|Option)$/.test(key) && !key.startsWith("characters.form."));
    for (const key of descriptions) expect(String(lookup(key)).length, key).toBeLessThanOrEqual(100);
  });
});
