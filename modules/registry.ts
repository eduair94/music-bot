import type { ModuleManifest } from "../interfaces/Module";
import characters from "./characters/manifest";
import community from "./community/manifest";
import economy from "./economy/manifest";
import games from "./games/manifest";
import giveaways from "./giveaways/manifest";
import invites from "./invites/manifest";
import moderation from "./moderation/manifest";
import rewards from "./rewards/manifest";
import rooms from "./rooms/manifest";
import starboard from "./starboard/manifest";
import tickets from "./tickets/manifest";

/**
 * Every feature module the bot loads; settings UIs list them in this order.
 * Adding a module = one line here plus its folder (modules/README.md). The
 * list is explicit on purpose: no directory scanning, so a stray folder never
 * ships by accident and the build keeps one obvious entry point.
 */
export const MODULES: readonly ModuleManifest[] = [
  // Listening community
  community,
  rewards,
  // Economy
  economy,
  // Games
  games,
  // Moderation
  moderation,
  // Server tools
  tickets,
  giveaways,
  starboard,
  invites,
  rooms,
  // AI
  characters
];
