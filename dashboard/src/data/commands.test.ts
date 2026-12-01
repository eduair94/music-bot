import { describe, expect, it } from "vitest";
// Relative imports keep this test loadable from the repo root's vitest run (no "@/" alias there).
import copy from "../../messages/en/commandsData.json";
import { categories, categoryDescriptions, commands, localizeUsage } from "./commands";

describe("commands catalogue", () => {
  it("has a unique id and name per command", () => {
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
    expect(new Set(commands.map((c) => c.name)).size).toBe(commands.length);
  });

  it("keeps the English descriptions in step with the catalog", () => {
    for (const command of commands) expect(copy.client.commands[command.id], command.name).toBe(command.description);
    expect(Object.keys(copy.client.commands)).toHaveLength(commands.length);
    for (const category of categories) {
      expect(copy.client.categories[category].description, category).toBe(categoryDescriptions[category]);
    }
  });

  it("translates only the descriptive usage placeholders", () => {
    const upper = (key: string) => key.toUpperCase();
    expect(localizeUsage("/play <song or URL> [next] [source]", upper)).toBe("/play <SONGORURL> [next] [source]");
    expect(localizeUsage("/loop [off|track|queue]", upper)).toBe("/loop [LOOPMODES]");
    expect(localizeUsage("/volume [0-100]", upper)).toBe("/volume [0-100]");
  });
});
