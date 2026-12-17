import { GatewayIntentBits } from "discord.js";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../modules/registry";
import { moduleIntents, toggleableModules } from "../../structs/moduleLoader";
import en from "../../locales/en.json";
import { FEATURE_MODULES } from "../../shared/featureModules";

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

  it("lists the same toggleable modules as shared/featureModules (what the dashboard offers)", () => {
    expect([...toggleableModules()]).toEqual([...FEATURE_MODULES]);
  });

  // Imports every module's whole graph (discord.js, mongoose, services, models,
  // i18n) for the first time in this file: ~14 s cold on a busy dev machine
  // (2026-12-17), well past vitest's 5 s default. Same reason and budget as
  // commandLanguage.test.ts, which imports every command.
  it("loads every module with commands that carry a name", async () => {
    for (const manifest of MODULES) {
      const { default: definition } = await manifest.load();
      for (const command of definition.commands) expect(command.data.name).toBeTruthy();
    }
  }, 180_000);
});
