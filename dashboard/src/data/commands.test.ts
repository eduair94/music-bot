import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// Relative imports keep this test loadable from the repo root's vitest run (no "@/" alias there).
import copy from "../../messages/en/commandsData.json";
import { categories, categoryDescriptions, commands, localizeUsage } from "./commands";

/** Commands the bot registers that the site leaves out on purpose, and why. */
const LEFT_OUT: Record<string, string> = {
  "/commanddisable": "an admin switch for other commands, not a feature",
  "/commanddisableall": "an admin switch for other commands, not a feature",
  "/commandenable": "an admin switch for other commands, not a feature",
  "/commandenableall": "an admin switch for other commands, not a feature",
  "/follow": "hidden until PRESENCE_INTENT_INSTANCES names an instance with the Presence Intent; list it once it is on",
  "/lastfm": "hidden until LASTFM_API_KEY/LASTFM_API_SECRET are set; list it once scrobbling is live",
  "/library": "needs the Spotify app out of development mode (5 users); listing it is the owner's call",
  "/say": "text-to-speech is off in production (no TTS key), so the command hides itself",
  "/sayconfig": "text-to-speech is off in production (no TTS key), so the command hides itself",
  "/user poster": "AI posters are off until an image key is set in production; list it once they are on",
};

/**
 * What the bot registers, read from its source (commands/*.ts at the repo root
 * and each feature module's modules/<name>/commands/*.ts): each command's name
 * and the names of its subcommands. Subcommands built in a loop (the effects)
 * are not seen, so they are not checked.
 */
function commandSourceFiles(): string[] {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const ts = (dir: string) => readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts")).map((file) => dir + file);
  const modules = root + "modules/";
  const inModules = existsSync(modules)
    ? readdirSync(modules, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(`${modules}${entry.name}/commands/`))
        .flatMap((entry) => ts(`${modules}${entry.name}/commands/`))
    : [];
  return [...ts(root + "commands/"), ...inModules];
}

function registeredCommands(): { name: string; subcommands: string[] }[] {
  return commandSourceFiles().map((file) => {
    const source = readFileSync(file, "utf8");
    const name = /SlashCommandBuilder\(\)\s*\.setName\("([^"]+)"\)/.exec(source)?.[1];
    if (!name) throw new Error(`${file}: no SlashCommandBuilder().setName("…") found`);
    const subcommands = source
      .split("addSubcommand(")
      .slice(1)
      .map((part) => /setName\("([^"]+)"\)/.exec(part)?.[1])
      .filter((sub): sub is string => Boolean(sub));
    return { name: `/${name}`, subcommands };
  });
}

describe("commands catalogue", () => {
  it("lists every command and subcommand the bot registers, or says why not", () => {
    const listed = new Set(commands.map((c) => c.name));
    const missing = registeredCommands().flatMap(({ name, subcommands }) => {
      if (name in LEFT_OUT) return [];
      if (subcommands.length === 0) return listed.has(name) ? [] : [name];
      return subcommands.map((sub) => `${name} ${sub}`).filter((full) => !listed.has(full) && !(full in LEFT_OUT));
    });
    expect(missing).toEqual([]);
  });

  it("lists only commands the bot registers, and leaves out only ones it has", () => {
    const registered = new Set(registeredCommands().map((c) => c.name));
    expect(commands.map((c) => c.name.split(" ")[0]).filter((name) => !registered.has(name))).toEqual([]);
    const registeredFull = new Set(registeredCommands().flatMap(({ name, subcommands }) => [name, ...subcommands.map((sub) => `${name} ${sub}`)]));
    expect(Object.keys(LEFT_OUT).filter((name) => !registeredFull.has(name))).toEqual([]);
  });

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
