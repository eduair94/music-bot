import { GatewayIntentBits } from "discord.js";
import { defineManifest } from "../../interfaces/Module";

/** Invites: the non-privileged GuildInvites intent keeps the invite snapshot current between lists. */
export default defineManifest({
  name: "invites",
  toggleable: true,
  intents: [GatewayIntentBits.GuildInvites],
  load: () => import(".")
});
