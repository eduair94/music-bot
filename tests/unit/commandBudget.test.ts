import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Discord registers at most 100 global slash commands per application; the
 * rest are dropped silently (structs/Bot.ts logs it at startup, too late).
 * This counts every command the bot can register (commands/*.ts and each
 * feature module's modules/<name>/commands/*.ts), hidden ones included,
 * since an env var can turn them on at any time.
 *
 * Read from the source on purpose: importing every command would start
 * services. When this fails, fold related commands into subcommands of one
 * command instead of adding top-level ones.
 */
const ROOT = join(__dirname, "..", "..");
const LIMIT = 100;

function commandFiles(): string[] {
  const top = readdirSync(join(ROOT, "commands"))
    .filter((f) => /\.ts$/.test(f) && !f.endsWith(".d.ts"))
    .map((f) => join(ROOT, "commands", f));
  const modulesDir = join(ROOT, "modules");
  const inModules = readdirSync(modulesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(modulesDir, d.name, "commands")))
    .flatMap((d) =>
      readdirSync(join(modulesDir, d.name, "commands"))
        .filter((f) => /\.ts$/.test(f) && !f.endsWith(".d.ts"))
        .map((f) => join(modulesDir, d.name, "commands", f))
    );
  return [...top, ...inModules];
}

function slashName(file: string): string | null {
  const source = readFileSync(file, "utf8");
  const match = source.match(/new SlashCommandBuilder\(\)\s*\.setName\(\s*["'`]([\w-]+)["'`]/);
  return match?.[1] ?? null;
}

describe("slash command budget", () => {
  const names = commandFiles()
    .map(slashName)
    .filter((name): name is string => name !== null);

  it(`stays within Discord's ${LIMIT} global commands`, () => {
    expect(names.length).toBeLessThanOrEqual(LIMIT);
  });

  it("gives every command a unique name", () => {
    const seen = new Set<string>();
    const duplicates = names.filter((name) => (seen.has(name) ? true : (seen.add(name), false)));
    expect(duplicates).toEqual([]);
  });
});
