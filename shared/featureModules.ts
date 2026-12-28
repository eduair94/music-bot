/**
 * The feature modules a server can turn off (GuildSettings.disabledModules),
 * in the order the bot's registry lists them. The bot loads the modules
 * themselves from modules/registry.ts; this list is the part the dashboard
 * needs without pulling in bot code. tests/unit/moduleRegistry.test.ts keeps
 * the two in step.
 */
export const FEATURE_MODULES = [
  "community",
  "rewards",
  "economy",
  "games",
  "moderation",
  "tickets",
  "giveaways",
  "starboard",
  "invites",
  "rooms",
  "characters"
] as const;

export type FeatureModuleId = (typeof FEATURE_MODULES)[number];

export function isFeatureModule(value: unknown): value is FeatureModuleId {
  return typeof value === "string" && (FEATURE_MODULES as readonly string[]).includes(value);
}
