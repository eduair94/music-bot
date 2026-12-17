import type { Client, GatewayIntentBits, Partials } from "discord.js";
import type { Command } from "./Command";

/**
 * A feature module: one domain of the bot (moderation, economy, tickets…)
 * kept in its own folder under modules/<name>/, with its commands, services,
 * models and listeners. Core music stays where it is (commands/, services/);
 * modules are everything a server may want on top of it, and may turn off.
 *
 * Layout and conventions: modules/README.md.
 */

/** What a module's `setup` gets: the process's client and its role in the fleet. */
export interface ModuleContext {
  client: Client;
  /**
   * The primary Bypass instance (not a fleet instance, not a premium private
   * bot). Modules are loaded only there today (structs/Bot.ts), so this is
   * true; listeners still check it, so loading modules elsewhere later can
   * never double the primary's posts, timers or rewards.
   */
  isPrimary: boolean;
}

/** The loaded part of a module (modules/<name>/index.ts, default export). */
export interface ModuleDefinition {
  /** Its slash commands. Names must be unique across the whole bot (tests/unit/commandBudget.test.ts). */
  commands: Command[];
  /**
   * Attach listeners, timers and component handlers. Called once per process,
   * after the commands are registered in memory. Must not throw for a missing
   * optional service: log and stay quiet instead.
   */
  setup?(context: ModuleContext): void | Promise<void>;
  /**
   * Runs on every Bypass instance, fleet ones included (never on a premium
   * private bot), for data the module records from what any instance plays,
   * e.g. listening minutes. Fleet instances load nothing else of the module.
   * Must be cheap and idempotent: it may run in several processes at once.
   */
  everyInstance?(context: ModuleContext): void | Promise<void>;
}

/**
 * The always-loaded part of a module (modules/<name>/manifest.ts): what the
 * process must know before it connects (gateway intents) and how to load the
 * rest. Kept tiny so importing every manifest costs nothing.
 */
export interface ModuleManifest {
  /**
   * Stable id, kebab-free lowercase ("moderation", "economy"). Also the
   * locale namespace (locales/en.json `<name>.*`), the prefix of its component
   * custom ids (`<name>:…` or `<name>-<part>:…`) and the key servers use to turn it off.
   */
  name: string;
  /** Whether a server can turn it off (/settings modules, dashboard). */
  toggleable: boolean;
  /**
   * Non-privileged gateway intents its listeners need on the primary
   * (e.g. GuildMessageReactions for the starboard). Privileged intents
   * (GuildMembers, GuildPresences, MessageContent) are refused by
   * tests/unit/moduleRegistry.test.ts: the primary is verified, and those
   * need Discord's review.
   */
  intents?: GatewayIntentBits[];
  /**
   * Structures its listeners must also get when they are not cached (e.g.
   * Message and Reaction for the starboard, which reacts to stars on old
   * messages). Joined to the primary's client options like `intents`.
   */
  partials?: Partials[];
  load(): Promise<{ default: ModuleDefinition }>;
}

/** Identity helper that keeps manifest literals type-checked. */
export function defineManifest(manifest: ModuleManifest): ModuleManifest {
  return manifest;
}

/** Identity helper that keeps module definitions type-checked. */
export function defineModule(definition: ModuleDefinition): ModuleDefinition {
  return definition;
}
