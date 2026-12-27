/**
 * Public links and commercial facts shared by the bot and the dashboard.
 *
 * The support invite is permanent (max_age 0, max_uses 0) and lands in
 * #welcome. The older permanent invite hjJQKp5zDU still works (bot lists link
 * it) but lands in #tickets, so new links use this one.
 */

export const SUPPORT_INVITE_URL = "https://discord.gg/KwKwtasGZE";

export const PATREON_URL = "https://www.patreon.com/c/u36360623";

/** Founder / Beta Tester tier, as charged on Patreon. */
export const FOUNDER_PRICE_USD = 3;

/** Member limit set on the Patreon tier. */
export const FOUNDER_SPOTS = 50;

/** The Bypass YouTube channel (@bypassmusicbot). */
export const YOUTUBE_CHANNEL_ID = "UCUoI74Q25j1vh9Z3OK2e4-A";

/** Public website (landing + dashboard). */
export const SITE_URL = "https://bypassmusicbot.com";

/**
 * Our own Spotify scraper + YouTube download provider that powers track
 * resolution. Credited ("Powered by …") on the player panel, Spotify play
 * embeds, lyrics/save cards and the landing footer.
 */
export const SPOTIFY_PROVIDER_HOST = "spotify.checkleaked.cc";
export const SPOTIFY_PROVIDER_URL = `https://${SPOTIFY_PROVIDER_HOST}`;

/** Production application id (used for listing and vote links). */
export const BOT_APPLICATION_ID = "1315125264786653225";

export const TOPGG_URL = `https://top.gg/bot/${BOT_APPLICATION_ID}`;
export const TOPGG_VOTE_URL = `${TOPGG_URL}/vote`;

/**
 * Bot permissions requested on invite: see and post in text channels (player
 * panel, embeds, threads, history), join and speak in voice and stage
 * channels, and set the voice channel status ("♪ Song"). Each one is listed
 * with its reason in ./invitePermissions (the unit test checks the two match).
 * Attach Files and Use External Emojis were dropped 2026-11-27: no music
 * feature used them. scripts/syncAppProfile.ts pushes this to Discord's
 * default install settings.
 */
export const INVITE_PERMISSIONS = "281754186370048";

export function botInviteUrl(clientId: string = BOT_APPLICATION_ID, guildId?: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    permissions: INVITE_PERMISSIONS,
    scope: "bot applications.commands",
    integration_type: "0"
  });
  if (guildId) {
    params.set("guild_id", guildId);
    params.set("disable_guild_select", "true");
  }
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

/**
 * Where the site's /invite sends a visitor. For the public application Discord
 * then returns them to /invite/added (a redirect registered in the application),
 * which shows the first steps and invites them to our server. Another application
 * does not have that address, and Discord refuses an unregistered one.
 */
export function siteInviteUrl(clientId: string): string {
  const url = new URL(botInviteUrl(clientId));
  if (clientId === BOT_APPLICATION_ID) {
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", `${SITE_URL}/invite/added`);
  }
  return url.toString();
}
