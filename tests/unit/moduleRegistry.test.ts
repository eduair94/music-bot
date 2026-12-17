import { GatewayIntentBits } from "discord.js";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules/registry";
import { moduleIntents, toggleableModules } from "../../structs/moduleLoader";
import en from "../../locales/en.json";

/** Need Discord's review for a verified bot such as the primary. */
const PRIVILEGED = [GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildPresences, GatewayIntentBits.MessageContent];

describe("feature module registry", () => {
  it("names every module once, in lowercase", () => {
    const names = MODULES.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9]*$/);
  });

  it("asks for no privileged intent", () => {
    for (const intent of moduleIntents()) expect(PRIVILEGED).not.toContain(intent);
  });

  it("gives every toggleable module a name and description for the settings UIs", () => {
    const copy = (en as unknown as { modules?: Record<string, { name?: string; description?: string }> }).modules ?? {};
    for (const name of toggleableModules()) {
      expect(copy[name]?.name, `locales/en.json modules.${name}.name`).toBeTruthy();
      expect(copy[name]?.description, `locales/en.json modules.${name}.description`).toBeTruthy();
    }
  });

  // Loading a module imports discord.js, mongoose and the services it uses for
  // the first time in this file: ~14 s cold on a busy dev machine (measured
  // 2026-12-17 with only the community module), well past the 5 s default.
  // Same reason and budget as commandLanguage.test.ts, which imports every command.
  // Imports every module's whole graph (services, models, settings, i18n):
  // five server-tool modules took ~8 s cold on the dev PC (2026-12-17), past
  // vitest's 5 s default.
  it("loads every module with commands that carry a name", async () => {
    for (const manifest of MODULES) {
      const { default: definition } = await manifest.load();
      for (const command of definition.commands) expect(command.data.name).toBeTruthy();
    }
    // Loading a module cold-loads discord.js and mongoose (9 s and 5 s measured on a loaded machine, ~14 s cold).
  }, 180_000);
});
