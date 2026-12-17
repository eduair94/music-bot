import { defineManifest } from "../../interfaces/Module";

/**
 * Moderation: /ban, /kick, /timeout, /warn and /mod (unban, untimeout, note,
 * cases, case, lockdown, config). No gateway intents: every action starts
 * from an interaction, which carries the members it needs.
 */
export default defineManifest({ name: "moderation", toggleable: true, load: () => import(".") });
