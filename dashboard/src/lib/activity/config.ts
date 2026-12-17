import "server-only";

/**
 * The games Activity's server settings, read at request time (the Docker
 * build has no env). The Activity belongs to the primary application, the
 * same one the site signs in with, so it reuses its OAuth client and bot token:
 *
 * - ACTIVITY_CLIENT_ID / ACTIVITY_CLIENT_SECRET override AUTH_DISCORD_ID /
 *   AUTH_DISCORD_SECRET only if the Activity ever lives on another app;
 * - DISCORD_BOT_TOKEN reads the activity instance (who is in it, which channel);
 * - AUTH_SECRET signs the Activity's session tokens and media links.
 *
 * Dev mode (never in production): the page also runs outside Discord with a
 * pretend user and instance, so the games can be played in a plain browser.
 */
export interface ActivityConfig {
  clientId: string;
  clientSecret: string;
  botToken: string;
  secret: string;
  devMode: boolean;
}

const DEV_SECRET = "bypass-activity-dev-only";

export function isDevMode(): boolean {
  return process.env.NODE_ENV !== "production";
}

export function activityConfig(): ActivityConfig {
  const devMode = isDevMode();
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || (devMode ? DEV_SECRET : "");
  return {
    clientId: process.env.ACTIVITY_CLIENT_ID || process.env.AUTH_DISCORD_ID || "",
    clientSecret: process.env.ACTIVITY_CLIENT_SECRET || process.env.AUTH_DISCORD_SECRET || "",
    botToken: process.env.DISCORD_BOT_TOKEN || "",
    secret,
    devMode,
  };
}
