import { ClientOptions, GatewayIntentBits, Options, Partials, type Presence } from "discord.js";
import { keepPresence, spotifyNow } from "../services/follow/logic";
import { isFollowed } from "../services/follow/registry";

/** How often stale presences are swept (seconds). */
const PRESENCE_SWEEP_S = 300;

/**
 * Whether this instance keeps a presence in memory (see `keepPresence`):
 * the followed member's, or a Spotify listener's.
 */
export function presenceWorthKeeping(presence: Presence): boolean {
  const guild = presence.guild;
  if (!guild) return false;
  return keepPresence({
    followed: isFollowed(guild.id, presence.userId),
    listeningOnSpotify: spotifyNow(presence.activities) !== null
  });
}

/**
 * Gateway options for this process. Slash commands and buttons arrive as
 * interactions, so guild and voice state events are all music needs; feature
 * modules add the non-privileged intents their listeners use (`moduleIntents`,
 * e.g. reactions for the starboard) and the partial structures they need
 * (`modulePartials`), on the primary only. An instance with
 * the Presence Intent (utils/instance `hasPresenceIntent`) also gets member
 * presences, for listen along; it caches only the ones worth keeping and
 * sweeps the rest.
 */
export function clientOptions(
  presence: boolean,
  keep: (presence: Presence) => boolean = presenceWorthKeeping,
  moduleIntents: readonly GatewayIntentBits[] = [],
  modulePartials: readonly Partials[] = []
): ClientOptions {
  const intents = [...new Set([GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates, ...moduleIntents])];
  const partials = modulePartials.length ? { partials: [...new Set(modulePartials)] } : {};
  if (!presence) return { intents, ...partials };
  return {
    ...partials,
    intents: [...intents, GatewayIntentBits.GuildPresences],
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      PresenceManager: { maxSize: 0, keepOverLimit: (value) => keep(value as Presence) }
    }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      presences: { interval: PRESENCE_SWEEP_S, filter: () => (value) => !keep(value as Presence) }
    }
  };
}
