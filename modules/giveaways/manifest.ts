import { defineManifest } from "../../interfaces/Module";

/** Giveaways: /giveaway, Enter / Leave buttons, a draw that survives restarts. */
export default defineManifest({ name: "giveaways", toggleable: true, load: () => import(".") });
