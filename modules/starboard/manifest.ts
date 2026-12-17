import { GatewayIntentBits, Partials } from "discord.js";
import { defineManifest } from "../../interfaces/Module";

/**
 * Starboard: reactions (non-privileged intent) and the Message/Reaction/User
 * partials, so stars on messages the bot hasn't cached (older ones, any
 * after a restart) still count.
 */
export default defineManifest({
  name: "starboard",
  toggleable: true,
  intents: [GatewayIntentBits.GuildMessageReactions],
  partials: [Partials.Message, Partials.Reaction, Partials.User],
  load: () => import(".")
});
