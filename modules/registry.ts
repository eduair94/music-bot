import type { ModuleManifest } from "../interfaces/Module";
import community from "./community/manifest";
import moderation from "./moderation/manifest";

/**
 * Every feature module the bot loads, in help-menu order. Adding a module =
 * one line here plus its folder (modules/README.md). The list is explicit on
 * purpose: no directory scanning, so a stray folder never ships by accident
 * and the build keeps one obvious entry point.
 */
export const MODULES: readonly ModuleManifest[] = [community, moderation];
