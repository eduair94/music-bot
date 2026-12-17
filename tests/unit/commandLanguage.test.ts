import { readdirSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { localizeCommandJson } from "../../utils/i18n";

/**
 * Discord's App Discovery check ("Your commands may not contain any harmful or
 * bad language") reads every localized string of every command with an
 * English word filter. A harmless word in another language that spells an
 * English slur keeps the app out of the App Directory. Confirmed on
 * 2026-12-05 with the portal's discoverability-state endpoint:
 *   nl "hoe" (= how)       flagged /patreon
 *   sv "pinga" (= to ping) flagged /releasefeed
 * The rest are English words any filter blocks; reword the translation, never
 * the English source, when one of them turns up.
 */
const BLOCKED = [
  "hoe", "hoes", "pinga", "cum", "slut", "porn", "hitler", "nazi",
  "negro", "negra", "nigga", "nigger", "fag", "cunt", "whore", "rape",
  "retard", "shit", "fuck", "bitch", "dick", "cock", "pussy",
];
const blocked = new Set(BLOCKED);

function strings(node: any, path: string, out: [string, string, string][]): [string, string, string][] {
  for (const field of ["name", "description"]) {
    if (node[field]) out.push([path, "en", node[field]]);
    for (const [locale, text] of Object.entries(node[`${field}_localizations`] ?? {})) {
      out.push([path, locale, text as string]);
    }
  }
  for (const option of node.options ?? []) strings(option, `${path} ${option.name}`, out);
  for (const choice of node.choices ?? []) strings(choice, `${path} [${choice.value}]`, out);
  return out;
}

describe("command language", () => {
  it("no command string, in any locale, contains a word Discord's discovery filter blocks", async () => {
    const dir = join(__dirname, "..", "..", "commands");
    const hits: string[] = [];
    let commands = 0;
    const loaded: any[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))) {
      loaded.push((await import(join(dir, file))).default);
    }
    // Feature modules' commands (modules/registry.ts) are registered too.
    const { MODULES } = await import("../../modules/registry");
    for (const manifest of MODULES) loaded.push(...(await manifest.load()).default.commands);
    for (const command of loaded) {
      if (!command?.data) continue;
      commands++;
      const json = localizeCommandJson(command.data.toJSON());
      for (const [path, locale, text] of strings(json, json.name, [])) {
        const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
        const bad = words.filter((word) => blocked.has(word));
        if (bad.length) hits.push(`/${path} (${locale}): "${text}" → ${bad.join(", ")}`);
      }
    }
    expect(commands).toBeGreaterThan(40);
    expect(hits).toEqual([]);
  }, 180_000);
});
