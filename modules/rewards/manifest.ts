import { defineManifest } from "../../interfaces/Module";

/** The Pass: daily and weekly music tasks, events, badges, card skins and the week's ranking (/pass). */
export default defineManifest({ name: "rewards", toggleable: true, load: () => import(".") });
