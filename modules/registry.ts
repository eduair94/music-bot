import type { ModuleManifest } from "../interfaces/Module";
import giveaways from "./giveaways/manifest";
import invites from "./invites/manifest";
import rooms from "./rooms/manifest";
import starboard from "./starboard/manifest";
import tickets from "./tickets/manifest";

/**
 * Every feature module the bot loads, in help-menu order. Adding a module =
 * one line here plus its folder (modules/README.md). The list is explicit on
 * purpose: no directory scanning, so a stray folder never ships by accident
 * and the build keeps one obvious entry point.
 */
export const MODULES: readonly ModuleManifest[] = [
  // Server tools
  tickets,
  giveaways,
  starboard,
  invites,
  rooms
];
