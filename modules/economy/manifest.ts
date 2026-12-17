import { defineManifest } from "../../interfaces/Module";

/** Economy: coins, gathering, crafting, games, quests, seasons, market and role shop. No gateway intents needed. */
export default defineManifest({ name: "economy", toggleable: true, load: () => import(".") });
