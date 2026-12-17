import { defineManifest } from "../../interfaces/Module";

/** Temporary voice rooms ("Join to create") and /room. Voice states are already on for music. */
export default defineManifest({ name: "rooms", toggleable: true, load: () => import(".") });
