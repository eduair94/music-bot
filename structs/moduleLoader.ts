import type { Collection, GatewayIntentBits, Partials } from "discord.js";
import type { Command } from "../interfaces/Command";
import type { ModuleContext, ModuleManifest } from "../interfaces/Module";
import { MODULES } from "../modules/registry";

/** Gateway intents every registered module asks for (deduplicated). */
export function moduleIntents(modules: readonly ModuleManifest[] = MODULES): GatewayIntentBits[] {
  return [...new Set(modules.flatMap((m) => m.intents ?? []))];
}

/** Partial structures every registered module asks for (deduplicated). */
export function modulePartials(modules: readonly ModuleManifest[] = MODULES): Partials[] {
  return [...new Set(modules.flatMap((m) => m.partials ?? []))];
}

/** The manifest a module name belongs to, if any. */
export function moduleNamed(name: string, modules: readonly ModuleManifest[] = MODULES): ModuleManifest | undefined {
  return modules.find((m) => m.name === name);
}

/** Names of the modules a server may turn off (settings UIs list these). */
export function toggleableModules(modules: readonly ModuleManifest[] = MODULES): string[] {
  return modules.filter((m) => m.toggleable).map((m) => m.name);
}

/**
 * Loads every module: puts its commands in the registry (tagged with the
 * module's name, which the router checks against the server's disabled
 * modules) and runs its setup. A module that fails to load is logged and
 * skipped, so one broken feature never takes music down.
 */
export async function loadFeatureModules(
  registry: Collection<string, Command>,
  context: ModuleContext,
  modules: readonly ModuleManifest[] = MODULES
): Promise<string[]> {
  const loaded: string[] = [];
  for (const manifest of modules) {
    try {
      const { default: definition } = await manifest.load();
      for (const command of definition.commands) {
        const name = command.data.name;
        if (registry.has(name)) throw new Error(`command /${name} is already registered`);
        command.module = manifest.name;
        registry.set(name, command);
      }
      await definition.setup?.(context);
      await definition.everyInstance?.(context);
      loaded.push(manifest.name);
    } catch (error) {
      console.error(`[Modules] ❌ ${manifest.name} failed to load:`, error);
    }
  }
  return loaded;
}

/**
 * On a fleet instance: only each module's `everyInstance` hook (no commands,
 * no setup). Failures are logged and skipped like on the primary.
 */
export async function loadFleetHooks(context: ModuleContext, modules: readonly ModuleManifest[] = MODULES): Promise<string[]> {
  const loaded: string[] = [];
  for (const manifest of modules) {
    try {
      const { default: definition } = await manifest.load();
      if (!definition.everyInstance) continue;
      await definition.everyInstance(context);
      loaded.push(manifest.name);
    } catch (error) {
      console.error(`[Modules] ❌ ${manifest.name} fleet hook failed:`, error);
    }
  }
  return loaded;
}
