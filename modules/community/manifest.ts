import { defineManifest } from "../../interfaces/Module";

/** Listening community: /rank, /leaderboard (every module's boards + server stats), /match. */
export default defineManifest({ name: "community", toggleable: true, load: () => import(".") });
