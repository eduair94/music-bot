import { defineManifest } from "../../interfaces/Module";

/** AI characters, /talk and /imagine. No gateway intents: everything runs on interactions. */
export default defineManifest({ name: "characters", toggleable: true, load: () => import(".") });
